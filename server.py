import http.server
import socketserver
import webbrowser
import os
import sys
import threading
import time
import requests
import json
import subprocess
import re
import glob as globmod
import random
import string
from collections import Counter, defaultdict
from datetime import datetime, timedelta

PORT = 8000
DIR = os.path.dirname(os.path.abspath(__file__))
BACKEND_DIR = os.path.join(DIR, "..", "backend")
LOG_DIR = os.path.join(DIR, "logs")
LOG_PATH = os.path.join(LOG_DIR, "ocpp.log")
os.makedirs(LOG_DIR, exist_ok=True)

OCPP_SCHEMAS_DIR = os.path.join(os.path.expanduser("~"), "Downloads", "OCPP_1.6_documentation", "OCPP_1.6_documentation", "schemas", "json")

WITH_BACKEND = "--with-backend" in sys.argv
BACKEND_PROC = None

BASE_URL = "https://cs-test.intelbras-cve-pro.com.br"
API_KEY = "fc961d23-0ebe-41df-b044-72fa60b3d89a"
PLATFORM = "API"

TOKEN = None
TENANT_UUID = None
TENANT_PK = None

class ProxyHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DIR, **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()

    def do_GET(self):
        if self.path == "/":
            self.path = "/dashboard.html"
        elif self.path == "/avaliacao.html":
            self.path = "/index.html"
        if self.path == "/api/v1/local/logs":
            return self._local_logs()
        if self.path == "/api/v1/autocheck/files":
            return self._autocheck_files()
        if self.path.startswith("/api/v1/autocheck/analyze"):
            return self._autocheck_analyze()
        if self.path == "/api/v1/ocppcheck/schemas":
            return self._ocpp_schemas()
        if self.path.startswith("/api/v1/ocppcheck/detect-stations"):
            return self._ocpp_detect_stations()
        if self.path.startswith("/api/v1/ocppcheck/scan") and "upload" not in self.path:
            return self._ocpp_scan()
        if self.path.startswith("/api/v1/ocppcheck/validate") and "upload" not in self.path:
            return self._ocpp_validate()
        if self.path == "/api/v1/ocppcheck/commands":
            return self._ocpp_commands()
        if self.path.startswith("/api/v1/ocppcheck/test-log"):
            return self._ocpp_command_test_from_log()
        if self.path.startswith("/api/v1/ocppcheck/validate-payload"):
            return self._ocpp_validate_payload()
        if self.path.startswith("/api/"):
            return self._proxy("GET")
        return super().do_GET()

    def do_POST(self):
        if self.path == "/login-proxy":
            return self._handle_login()
        if self.path == "/set-session":
            return self._set_session()
        if self.path == "/api/v1/ocppcheck/command-test":
            return self._ocpp_command_test()
        if self.path == "/api/v1/ocppcheck/scan-upload":
            return self._ocpp_scan_upload()
        if self.path == "/api/v1/ocppcheck/validate-upload":
            return self._ocpp_validate_upload()
        if self.path == "/api/v1/ocppcheck/detect-stations":
            return self._ocpp_detect_stations()
        if self.path == "/api/v1/autocheck/validate-message":
            return self._autocheck_validate_message()
        if self.path.startswith("/api/"):
            return self._proxy("POST")
        self.send_error(405)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.end_headers()

    def _proxy(self, method):
        target = f"{BASE_URL}{self.path}"

        body = None
        length = int(self.headers.get("Content-Length", 0) or 0)
        if length > 0:
            body = self.rfile.read(length)

        headers = {
            "Api-Key": API_KEY,
            "Platform": PLATFORM,
            "Content-Type": "application/json",
            "Accept": "*/*",
        }

        if TOKEN:
            headers["Authorization"] = f"Bearer {TOKEN}"
            headers["authorization"] = TOKEN
            headers["tenant_uuid"] = TENANT_UUID
            headers["x-tenant-uuid"] = TENANT_UUID
            headers["tenant_pk"] = str(TENANT_PK)
            headers["x-tenant-pk"] = str(TENANT_PK)

        try:
            print(f"[PROXY] {method} {target}")
            r = requests.request(method, target, headers=headers, data=body, timeout=30)
            print(f"[PROXY] -> {r.status_code}")
            self.send_response(r.status_code)
            for k, v in r.headers.items():
                k_lower = k.lower()
                if k_lower not in ("transfer-encoding", "content-encoding", "content-length", "connection", "server"):
                    self.send_header(k, v)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(r.content)
        except Exception as e:
            print(f"[PROXY] Error: {e}")
            self.send_response(502)
            self.send_header("Content-Type", "application/json")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(json.dumps({"error": str(e)}).encode())

    def _handle_login(self):
        global TOKEN, TENANT_UUID, TENANT_PK
        length = int(self.headers.get("Content-Length", 0) or 0)
        body = json.loads(self.rfile.read(length).decode()) if length else {}

        url = f"{BASE_URL}/api/v1/login"
        headers = {
            "Api-Key": API_KEY,
            "Platform": PLATFORM,
            "Content-Type": "application/json",
        }
        payload = {"email": body.get("email"), "password": body.get("password"), "recaptchaResponse": "string"}

        print(f"[LOGIN] Attempt login for {payload.get('email')}")
        for attempt in range(6):
            try:
                r = requests.post(url, headers=headers, json=payload, timeout=15)
                print(f"[LOGIN] -> {r.status_code}")
                if r.status_code == 200:
                    data = r.json()
                    TOKEN = data["token"]
                    TENANT_UUID = data["user"]["tenant_uuid"]
                    TENANT_PK = data["user"]["tenant_pk"]
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Access-Control-Allow-Origin", "*")
                    self.end_headers()
                    self.wfile.write(json.dumps(data).encode())
                    return
                if r.status_code == 429:
                    wait = r.json().get("retryAfterSeconds", 60)
                    print(f"[LOGIN] Rate limited, waiting {wait}s")
                    time.sleep(wait)
                    continue
            except Exception as e:
                print(f"[LOGIN] Error: {e}")
                time.sleep(2 ** attempt)
                continue
            time.sleep(2 ** attempt)

        self.send_response(401)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(json.dumps({"error": "Falha no login apos tentativas"}).encode())

    def _set_session(self):
        global TOKEN, TENANT_UUID, TENANT_PK
        length = int(self.headers.get("Content-Length", 0) or 0)
        body = json.loads(self.rfile.read(length).decode()) if length else {}
        TOKEN = body.get("token")
        TENANT_UUID = body.get("tenant_uuid")
        TENANT_PK = body.get("tenant_pk")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(json.dumps({"ok": True}).encode())

    def _autocheck_files(self):
        downloads = os.path.expanduser(r"~\Downloads\intelbras-*-to-*")
        search_roots = globmod.glob(downloads)
        if not search_roots:
            search_roots = [os.path.expanduser(r"~\Downloads")]
        files = []
        for root in search_roots:
            if os.path.isdir(root):
                for f in os.listdir(root):
                    if f.endswith(".log"):
                        full = os.path.join(root, f)
                        files.append({
                            "name": f,
                            "path": full,
                            "size": os.path.getsize(full),
                            "mtime": os.path.getmtime(full),
                        })
                    elif os.path.isdir(os.path.join(root, f)):
                        for inner in os.listdir(os.path.join(root, f)):
                            if inner.endswith(".log"):
                                full = os.path.join(root, f, inner)
                                files.append({
                                    "name": f"intelbras-{inner}",
                                    "path": full,
                                    "size": os.path.getsize(full),
                                    "mtime": os.path.getmtime(full),
                                })
        files.sort(key=lambda x: x["mtime"], reverse=True)
        self._json_response(files)

    def _autocheck_analyze(self):
        from urllib.parse import urlparse, parse_qs
        qs = parse_qs(urlparse(self.path).query)
        file_path = qs.get("file", [None])[0]
        if not file_path:
            return self._json_response({"error": "Missing 'file' param"}, 400)

        if not os.path.exists(file_path):
            return self._json_response({"error": f"File not found: {file_path}"}, 404)

        try:
            with open(file_path, "r", encoding="utf-8", errors="replace") as f:
                lines = f.readlines()
        except Exception as e:
            return self._json_response({"error": str(e)}, 500)

        total_lines = len(lines)
        error_lines = [l for l in lines if "[ERROR]" in l]
        transport_errors = [l for l in error_lines if "Transport error" in l]
        device_not_reg = [l for l in error_lines if "not registered" in l]

        station_counter = Counter()
        station_last_error = {}
        station_errors = defaultdict(list)

        for line in transport_errors:
            m = re.search(r"chargeBoxId=([^,\s]+)", line)
            if m:
                cid = m.group(1)
                station_counter[cid] += 1
                station_last_error[cid] = line.strip()
                station_errors[cid].append(line.strip())

        for line in device_not_reg:
            m = re.search(r"Device Reader MAC (\S+)", line)
            if m:
                mac = m.group(1)
                station_counter[mac] += 1
                station_last_error[mac] = line.strip()
                station_errors[mac].append(line.strip())

        unique_stations = len(station_counter)
        error_rate = round(total_lines / max(len(error_lines), 1), 1)

        hourly = Counter()
        for line in error_lines:
            m = re.search(r"(\d{2}):\d{2}:\d{2}\.\d+", line)
            if m:
                hourly[int(m.group(1))] += 1

        hourly_dist = [{"hour": h, "count": hourly.get(h, 0)} for h in range(24)]
        peak_hour = max(hourly, key=hourly.get) if hourly else None

        stations_list = [
            {
                "chargeBoxId": cid,
                "error_count": count,
                "type": "Transport error" if "Transport error" in (station_last_error.get(cid) or "") else "Device not registered",
                "last_error": (station_last_error.get(cid) or "")[:200],
            }
            for cid, count in station_counter.most_common()
        ]

        clusters = []
        if transport_errors:
            timestamps = []
            for line in transport_errors:
                m = re.search(r"(\d{2}/\d{2}/\d{4} \d{2}:\d{2}:\d{2})", line)
                if m:
                    try:
                        ts = datetime.strptime(m.group(1), "%d/%m/%Y %H:%M:%S")
                        timestamps.append(ts)
                    except:
                        pass
            timestamps.sort()
            if timestamps:
                cluster = [timestamps[0]]
                for i in range(1, len(timestamps)):
                    if (timestamps[i] - cluster[-1]).total_seconds() <= 60:
                        cluster.append(timestamps[i])
                    else:
                        if len(cluster) >= 3:
                            cid_in_cluster = set()
                            for ts in cluster:
                                for line in transport_errors:
                                    if ts.strftime("%d/%m/%Y %H:%M:%S") in line:
                                        mm = re.search(r"chargeBoxId=([^,\s]+)", line)
                                        if mm:
                                            cid_in_cluster.add(mm.group(1))
                            clusters.append({
                                "start": cluster[0].strftime("%H:%M:%S"),
                                "end": cluster[-1].strftime("%H:%M:%S"),
                                "count": len(cluster),
                                "stations_affected": len(cid_in_cluster),
                                "stations": sorted(cid_in_cluster),
                            })
                        cluster = [timestamps[i]]
                if len(cluster) >= 3:
                    cid_in_cluster = set()
                    for ts in cluster:
                        for line in transport_errors:
                            if ts.strftime("%d/%m/%Y %H:%M:%S") in line:
                                mm = re.search(r"chargeBoxId=([^,\s]+)", line)
                                if mm:
                                    cid_in_cluster.add(mm.group(1))
                    clusters.append({
                        "start": cluster[0].strftime("%H:%M:%S"),
                        "end": cluster[-1].strftime("%H:%M:%S"),
                        "count": len(cluster),
                        "stations_affected": len(cid_in_cluster),
                        "stations": sorted(cid_in_cluster),
                    })

        anomalies = []
        for cid, count in station_counter.most_common(5):
            if count >= 3:
                typ = "Transport error" if any("Transport error" in e for e in station_errors[cid]) else "Device not registered"
                anomalies.append({
                    "severity": "alta" if count >= 5 else "media",
                    "station": cid if cid.startswith(("QUXM", "ODF", "NKY", "N6R", "OOE", "OGP", "FEB", "JDB", "OIL", "ORO", "SN")) else None,
                    "mac": cid if ":" in cid else None,
                    "type": typ,
                    "count": count,
                    "recommendation": "Verificar conexão de rede do carregador" if "Transport" in typ else "Registrar leitor RFID na plataforma",
                })
        for cl in clusters:
            if cl["count"] >= 5:
                anomalies.append({
                    "severity": "alta",
                    "station": None,
                    "mac": None,
                    "type": "Pico de erros em curto período",
                    "count": cl["count"],
                    "detail": f"{cl['count']} erros entre {cl['start']} e {cl['end']}, {cl['stations_affected']} estações afetadas",
                    "recommendation": "Verificar conectividade geral da rede/cloud no período",
                })
        if device_not_reg and len(device_not_reg) > 5:
            anomalies.append({
                "severity": "media",
                "station": None,
                "mac": "30:e1:f1:c0:25:36",
                "type": "Leitor RFID não registrado",
                "count": len(device_not_reg),
                "recommendation": "Registrar o leitor RFID MAC 30:e1:f1:c0:25:36 na plataforma Intelbras CVE",
            })

        result = {
            "file": os.path.basename(file_path),
            "total_lines": total_lines,
            "total_errors": len(error_lines),
            "transport_errors": len(transport_errors),
            "device_not_registered": len(device_not_reg),
            "unique_stations_with_errors": unique_stations,
            "error_rate_per_1000": error_rate,
            "peak_error_hour": f"{peak_hour:02d}:00" if peak_hour is not None else None,
            "peak_error_count": hourly.get(peak_hour, 0) if peak_hour else 0,
            "stations": stations_list,
            "hourly": hourly_dist,
            "clusters": clusters,
            "anomalies": anomalies,
        }
        return self._json_response(result)

    _ac_pending_calls = {}

    def _autocheck_validate_message(self):
        length = int(self.headers.get("Content-Length", 0) or 0)
        body = json.loads(self.rfile.read(length).decode()) if length else {}
        message = body.get("message")
        if not isinstance(message, list) or len(message) < 2:
            return self._json_response({"valid": False, "error": "Invalid OCPP message format"})

        msg_type = message[0]
        unique_id = str(message[1])
        schemas = _load_ocpp_schemas()
        import jsonschema as jsv
        from jsonschema import ValidationError as JVE

        if msg_type == 2 and len(message) >= 4:
            action = str(message[2])
            payload = message[3] if isinstance(message[3], dict) else {}
            ProxyHandler._ac_pending_calls[unique_id] = action
            schema = schemas.get(action)
            if not schema:
                if action == "Heartbeat":
                    return self._json_response({"action": action, "direction": "S->C", "valid": True, "errors": []})
                return self._json_response({"action": action, "direction": "S->C", "valid": None, "error": f"Schema not found: {action}"})
            try:
                jsv.validate(payload, schema)
                return self._json_response({"action": action, "direction": "S->C", "valid": True, "errors": []})
            except JVE as e:
                return self._json_response({"action": action, "direction": "S->C", "valid": False, "errors": [e.message]})
        elif msg_type == 3 and len(message) >= 3:
            payload = message[2] if isinstance(message[2], dict) else {}
            action = ProxyHandler._ac_pending_calls.pop(unique_id, None) or "Response"
            schema = schemas.get(action + "Response")
            if not schema:
                if action == "Heartbeat":
                    return self._json_response({"action": action, "direction": "C->S", "valid": True, "errors": []})
                return self._json_response({"action": action, "direction": "C->S", "valid": None, "error": f"Schema not found: {action}Response"})
            try:
                jsv.validate(payload, schema)
                return self._json_response({"action": action, "direction": "C->S", "valid": True, "errors": []})
            except JVE as e:
                return self._json_response({"action": action, "direction": "C->S", "valid": False, "errors": [e.message]})
        elif msg_type == 4 and len(message) >= 4:
            action = ProxyHandler._ac_pending_calls.pop(unique_id, None) or "Unknown"
            return self._json_response({"action": action, "direction": "C->S", "valid": False, "error": f"CallError: {message[2]} - {message[3] if len(message) > 3 else ''}"})
        else:
            return self._json_response({"valid": False, "error": "Unknown OCPP message type"})

    def _ocpp_schemas(self):
        schemas = {}
        if os.path.isdir(OCPP_SCHEMAS_DIR):
            for f in sorted(os.listdir(OCPP_SCHEMAS_DIR)):
                if f.endswith(".json"):
                    name = f.replace(".json", "")
                    with open(os.path.join(OCPP_SCHEMAS_DIR, f), "r", encoding="utf-8") as sf:
                        try:
                            schema = json.load(sf)
                            props = schema.get("properties", {})
                            required = schema.get("required", [])
                            schemas[name] = {
                                "title": schema.get("title", name),
                                "type": schema.get("type", "object"),
                                "required": required,
                                "fields": {k: {"type": v.get("type"), "enum": v.get("enum"), "required": k in required} for k, v in props.items()},
                            }
                        except:
                            pass
        return self._json_response(schemas)

    def _parse_ocpp_messages(self, lines, station_id=None):
        station_lines = lines
        if station_id:
            station_lines = [l for l in lines if f"chargeBoxId={station_id}," in l or f"chargeBoxId={station_id}]" in l]

        pending_requests = {}
        messages = []

        for line in station_lines:
            m = re.search(r"(Received|Sending):\s*(\[.*\])\s*$", line)
            if not m:
                continue
            direction = m.group(1)
            try:
                msg = json.loads(m.group(2))
            except:
                continue
            if not isinstance(msg, list) or len(msg) < 2:
                continue

            msg_type = msg[0]
            unique_id = str(msg[1])
            payload = {}

            if msg_type == 2 and len(msg) >= 4:
                action = str(msg[2])
                payload = msg[3] if isinstance(msg[3], dict) else {}
                pending_requests[unique_id] = action
            elif msg_type == 3 and len(msg) >= 3:
                action = pending_requests.pop(unique_id, "Response")
                payload = msg[2] if isinstance(msg[2], dict) else {}
            elif msg_type == 4 and len(msg) >= 4:
                action = pending_requests.pop(unique_id, "Error")
                payload = {"errorCode": msg[2], "errorDescription": msg[3] if len(msg) > 3 else ""}
            else:
                continue

            exp = re.search(r"(\d{2}/\d{2}/\d{4} \d{2}:\d{2}:\d{2}\.\d+)", line)
            timestamp = exp.group(1) if exp else ""
            messages.append({
                "timestamp": timestamp,
                "direction": direction,
                "action": action,
                "message_type": msg_type,
                "payload": payload,
                "raw": line.strip(),
            })
        return messages

    def _ocpp_scan(self):
        from urllib.parse import urlparse, parse_qs
        qs = parse_qs(urlparse(self.path).query)
        file_path = qs.get("file", [None])[0]
        station_id = qs.get("station", [None])[0]
        if not file_path or not station_id:
            return self._json_response({"error": "Missing 'file' or 'station' param"}, 400)
        if not os.path.exists(file_path):
            return self._json_response({"error": f"File not found: {file_path}"}, 404)
        with open(file_path, "r", encoding="utf-8", errors="replace") as f:
            lines = f.readlines()

        messages = self._parse_ocpp_messages(lines, station_id)
        if not messages:
            return self._json_response({"error": f"No messages found for station {station_id}"}, 404)

        from collections import Counter
        action_counts = Counter(m["action"] for m in messages)
        actions = []
        for action, count in action_counts.most_common():
            has_req = any(m["action"] == action and m["direction"] == "Received" for m in messages)
            has_resp = any(m["action"] == action and m["direction"] == "Sending" for m in messages)
            sample = next((m["payload"] for m in messages if m["action"] == action and isinstance(m["payload"], dict)), {})
            actions.append({
                "action": action,
                "count": count,
                "has_request": has_req,
                "has_response": has_resp,
                "sample_fields": list(sample.keys())[:10],
            })

        return self._json_response({
            "station": station_id,
            "file": os.path.basename(file_path),
            "total_lines": len(lines),
            "station_lines": len([l for l in lines if station_id in l]),
            "parsed": len(messages),
            "actions": actions,
        })

    def _ocpp_scan_upload(self):
        """Recebe conteúdo de arquivo via POST e faz o scan OCPP."""
        length = int(self.headers.get("Content-Length", 0) or 0)
        body = json.loads(self.rfile.read(length).decode()) if length else {}
        content = body.get("content", "")
        station_id = body.get("station", "")
        if not content or not station_id:
            return self._json_response({"error": "Missing 'content' or 'station'"}, 400)
        lines = content.split("\n")
        messages = self._parse_ocpp_messages(lines, station_id)
        if not messages:
            return self._json_response({"error": f"No messages found for station {station_id}"}, 404)
        from collections import Counter
        action_counts = Counter(m["action"] for m in messages)
        actions = []
        for action, count in action_counts.most_common():
            has_req = any(m["action"] == action and m["direction"] == "Received" for m in messages)
            has_resp = any(m["action"] == action and m["direction"] == "Sending" for m in messages)
            sample = next((m["payload"] for m in messages if m["action"] == action and isinstance(m["payload"], dict)), {})
            actions.append({
                "action": action,
                "count": count,
                "has_request": has_req,
                "has_response": has_resp,
                "sample_fields": list(sample.keys())[:10],
            })
        return self._json_response({
            "station": station_id,
            "file": "upload",
            "total_lines": len(lines),
            "station_lines": len([l for l in lines if station_id in l]),
            "parsed": len(messages),
            "actions": actions,
        })

    def _ocpp_validate(self):
        from urllib.parse import urlparse, parse_qs
        qs = parse_qs(urlparse(self.path).query)
        file_path = qs.get("file", [None])[0]
        station_id = qs.get("station", [None])[0]
        action_filter = qs.get("action", [None])[0]
        if not file_path or not station_id:
            return self._json_response({"error": "Missing 'file' or 'station' param"}, 400)
        if not os.path.exists(file_path):
            return self._json_response({"error": f"File not found: {file_path}"}, 404)

        with open(file_path, "r", encoding="utf-8", errors="replace") as f:
            lines = f.readlines()

        messages = self._parse_ocpp_messages(lines, station_id)
        if not messages:
            return self._json_response({"error": f"No messages found for station {station_id}"}, 404)

        if action_filter:
            messages = [m for m in messages if m["action"] == action_filter]
            if not messages:
                return self._json_response({"error": f"No {action_filter} messages for station {station_id}"}, 404)

        schemas_cache = {}
        if os.path.isdir(OCPP_SCHEMAS_DIR):
            for f in os.listdir(OCPP_SCHEMAS_DIR):
                if f.endswith(".json"):
                    with open(os.path.join(OCPP_SCHEMAS_DIR, f), "r", encoding="utf-8") as sf:
                        try:
                            schemas_cache[f.replace(".json", "")] = json.load(sf)
                        except:
                            pass

        import jsonschema as jsv
        from jsonschema import ValidationError

        results = []
        for m in messages:
            action = m["action"]
            direction = m["direction"]
            payload = m["payload"]

            schema_name = action if direction == "Received" else action + "Response"
            if schema_name not in schemas_cache:
                results.append({
                    "timestamp": m["timestamp"],
                    "direction": direction,
                    "action": action,
                    "message_type": m["message_type"],
                    "status": "skipped",
                    "errors": [f"Schema not found: {schema_name}"],
                    "payload": payload,
                })
                continue

            schema = schemas_cache[schema_name]
            try:
                jsv.validate(payload, schema)
                results.append({
                    "timestamp": m["timestamp"],
                    "direction": direction,
                    "action": action,
                    "message_type": m["message_type"],
                    "status": "pass",
                    "errors": [],
                    "payload": payload,
                })
            except ValidationError as e:
                results.append({
                    "timestamp": m["timestamp"],
                    "direction": direction,
                    "action": action,
                    "message_type": m["message_type"],
                    "status": "fail",
                    "errors": [e.message],
                    "payload": payload,
                })

        total = len(results)
        passed = sum(1 for r in results if r["status"] == "pass")
        failed = sum(1 for r in results if r["status"] == "fail")
        skipped = sum(1 for r in results if r["status"] == "skipped")
        error_summary = {}
        for r in results:
            for err in r["errors"]:
                error_summary[err] = error_summary.get(err, 0) + 1

        top_errors = sorted(error_summary.items(), key=lambda x: -x[1])[:5]

        return self._json_response({
            "station": station_id,
            "file": os.path.basename(file_path),
            "action": action_filter or "all",
            "total": total,
            "pass": passed,
            "fail": failed,
            "skipped": skipped,
            "top_errors": [{"msg": e, "count": c} for e, c in top_errors],
            "details": results[-500:],
        })

    def _ocpp_validate_upload(self):
        """Valida mensagens OCPP de conteúdo enviado via POST."""
        length = int(self.headers.get("Content-Length", 0) or 0)
        body = json.loads(self.rfile.read(length).decode()) if length else {}
        content = body.get("content", "")
        station_id = body.get("station", "")
        action_filter = body.get("action", "")
        if not content or not station_id:
            return self._json_response({"error": "Missing 'content' or 'station'"}, 400)
        lines = content.split("\n")
        messages = self._parse_ocpp_messages(lines, station_id)
        if not messages:
            return self._json_response({"error": f"No messages found for station {station_id}"}, 404)
        if action_filter:
            messages = [m for m in messages if m["action"] == action_filter]
            if not messages:
                return self._json_response({"error": f"No {action_filter} messages for station {station_id}"}, 404)

        schemas_cache = {}
        if os.path.isdir(OCPP_SCHEMAS_DIR):
            for f in os.listdir(OCPP_SCHEMAS_DIR):
                if f.endswith(".json"):
                    with open(os.path.join(OCPP_SCHEMAS_DIR, f), "r", encoding="utf-8") as sf:
                        try:
                            schemas_cache[f.replace(".json", "")] = json.load(sf)
                        except:
                            pass

        import jsonschema as jsv
        from jsonschema import ValidationError

        results = []
        for m in messages:
            action = m["action"]
            direction = m["direction"]
            payload = m["payload"]
            schema_name = action if direction == "Received" else action + "Response"
            if schema_name not in schemas_cache:
                results.append({
                    "timestamp": m["timestamp"],
                    "direction": direction,
                    "action": action,
                    "message_type": m["message_type"],
                    "status": "skipped",
                    "errors": [f"Schema not found: {schema_name}"],
                    "payload": payload,
                })
                continue
            schema = schemas_cache[schema_name]
            try:
                jsv.validate(payload, schema)
                results.append({
                    "timestamp": m["timestamp"],
                    "direction": direction,
                    "action": action,
                    "message_type": m["message_type"],
                    "status": "pass",
                    "errors": [],
                    "payload": payload,
                })
            except ValidationError as e:
                results.append({
                    "timestamp": m["timestamp"],
                    "direction": direction,
                    "action": action,
                    "message_type": m["message_type"],
                    "status": "fail",
                    "errors": [e.message],
                    "payload": payload,
                })

        total = len(results)
        passed = sum(1 for r in results if r["status"] == "pass")
        failed = sum(1 for r in results if r["status"] == "fail")
        skipped = sum(1 for r in results if r["status"] == "skipped")
        error_summary = {}
        for r in results:
            for err in r["errors"]:
                error_summary[err] = error_summary.get(err, 0) + 1
        top_errors = sorted(error_summary.items(), key=lambda x: -x[1])[:5]
        return self._json_response({
            "station": station_id,
            "file": "upload",
            "action": action_filter or "all",
            "total": total,
            "pass": passed,
            "fail": failed,
            "skipped": skipped,
            "top_errors": [{"msg": e, "count": c} for e, c in top_errors],
            "details": results[-500:],
        })

    def _ocpp_detect_stations(self):
        """Detecta estações em um arquivo de log."""
        import re
        stations = set()
        if self.command == 'POST':
            length = int(self.headers.get("Content-Length", 0) or 0)
            body = json.loads(self.rfile.read(length).decode()) if length else {}
            content = body.get("content", "")
            fname = "upload"
            lines = content.split("\n")
        else:
            from urllib.parse import urlparse, parse_qs
            qs = parse_qs(urlparse(self.path).query)
            file_path = qs.get("file", [None])[0]
            if not file_path or not os.path.exists(file_path):
                return self._json_response({"error": "File not found"}, 404)
            fname = os.path.basename(file_path)
            with open(file_path, "r", encoding="utf-8", errors="replace") as f:
                lines = f.readlines()
        # Extract chargeBoxId=XXX patterns (the reliable way)
        for line in lines:
            for m in re.finditer(r'chargeBoxId\s*=\s*([A-Za-z0-9_-]+)', line, re.IGNORECASE):
                sid = m.group(1).strip()
                if len(sid) >= 3:
                    stations.add(sid)
        station_list = sorted(stations, key=lambda s: (-len(s), s))[:100]
        return self._json_response({
            "file": fname,
            "total_lines": len(lines),
            "stations": station_list,
        })

    def _ocpp_commands(self):
        """Retorna todos os comandos OCPP 1.6 com schemas, payloads de exemplo e info da API."""
        schemas = _load_ocpp_schemas()
        commands = []

        # Dados adicionais dos comandos C->S (client-to-server - estação envia)
        cs_commands = {
            "BootNotification":     {"desc": "Notificação de inicialização da estação", "direction": "C->S"},
            "Heartbeat":            {"desc": "Batimento cardíaco da estação", "direction": "C->S"},
            "StatusNotification":   {"desc": "Notificação de status do conector", "direction": "C->S"},
            "Authorize":            {"desc": "Autorização de RFID/tag", "direction": "C->S"},
            "StartTransaction":     {"desc": "Início de transação de recarga", "direction": "C->S"},
            "MeterValues":          {"desc": "Valores de medição do medidor", "direction": "C->S"},
            "StopTransaction":      {"desc": "Fim de transação de recarga", "direction": "C->S"},
            "DiagnosticsStatusNotification": {"desc": "Status do diagnóstico", "direction": "C->S"},
            "FirmwareStatusNotification":    {"desc": "Status do firmware", "direction": "C->S"},
            "DataTransfer":         {"desc": "Transferência de dados (estação)", "direction": "C->S"},
        }

        all_actions = set()
        for name in schemas:
            base = name.replace("Response", "")
            if not name.endswith("Response"):
                all_actions.add(name)

        for action in sorted(all_actions):
            req_schema = schemas.get(action, {})
            resp_schema = schemas.get(action + "Response", {})

            api_info = OCPP_API_MAP.get(action, {})
            direction = api_info.get("direction", cs_commands.get(action, {}).get("direction", "C->S"))
            desc = api_info.get("desc", cs_commands.get(action, {}).get("desc", ""))

            # Generate sample payloads
            sample_req = _generate_sample_from_schema(req_schema)
            sample_resp = _generate_sample_from_schema(resp_schema)

            # Extract field details
            req_fields = []
            for fname, fprops in req_schema.get("properties", {}).items():
                req_fields.append({
                    "name": fname,
                    "type": fprops.get("type", "unknown"),
                    "required": fname in req_schema.get("required", []),
                    "enum": fprops.get("enum", []),
                    "format": fprops.get("format", ""),
                })

            resp_fields = []
            for fname, fprops in resp_schema.get("properties", {}).items():
                resp_fields.append({
                    "name": fname,
                    "type": fprops.get("type", "unknown"),
                    "required": fname in resp_schema.get("required", []),
                    "enum": fprops.get("enum", []),
                    "format": fprops.get("format", ""),
                })

            commands.append({
                "action": action,
                "direction": direction,
                "direction_label": OCPP_CATEGORIES.get(direction, direction),
                "description": desc,
                "has_api": bool(api_info),
                "api_endpoint": api_info.get("api", "").replace("{id}", "{station_id}") if api_info else None,
                "api_method": api_info.get("method", "") if api_info else None,
                "request_schema": {
                    "required": req_schema.get("required", []),
                    "fields": req_fields,
                    "sample": sample_req,
                },
                "response_schema": {
                    "required": resp_schema.get("required", []),
                    "fields": resp_fields,
                    "sample": sample_resp,
                },
            })

        return self._json_response({
            "count": len(commands),
            "commands": commands,
            "categories": OCPP_CATEGORIES,
        })

    def _ocpp_command_test(self):
        """Testa um comando OCPP contra uma estação via API Intelbras."""
        import urllib.parse
        length = int(self.headers.get("Content-Length", 0) or 0)
        body = json.loads(self.rfile.read(length).decode()) if length else {}

        action = body.get("action", "")
        station_id = body.get("station_id", "")
        custom_payload = body.get("payload", None)

        if not action or not station_id:
            return self._json_response({"error": "Missing 'action' or 'station_id'"}, 400)

        api_info = OCPP_API_MAP.get(action)
        if not api_info:
            return self._json_response({
                "error": f"Comando '{action}' não possui API mapeada",
                "testable": False,
                "action": action,
                "note": "Este comando é enviado pela estação (C->S). Use a validação por log.",
            }, 400)

        schemas = _load_ocpp_schemas()
        req_schema = schemas.get(action, {})
        resp_schema = schemas.get(action + "Response", {})

        # Use custom payload or generate sample
        if custom_payload:
            payload = custom_payload
        else:
            payload = _generate_sample_from_schema(req_schema)

        # Validate request payload against request schema
        import jsonschema as jsv
        from jsonschema import ValidationError as JsValidationError
        req_errors = []
        try:
            jsv.validate(payload, req_schema)
        except JsValidationError as e:
            req_errors.append(e.message)

        # Try calling the Intelbras API
        api_url = api_info["api"].replace("{id}", station_id)
        target = f"{BASE_URL}{api_url}"
        method = api_info["method"]

        # v1.2 operations API uses chargePointSelectList in body instead of {id} in URL
        is_v12 = "/operations/v1.2/" in api_url
        if is_v12:
            body = dict(payload)
            # Map OCPP schema field names to Intelbras API field names
            field_map = {"startTime": "start", "stopTime": "stop"}
            for old_key, new_key in field_map.items():
                if old_key in body:
                    body[new_key] = body.pop(old_key)
            body["chargePointSelectList"] = [{
                "chargeBoxId": station_id,
                "chargeBoxDescription": "string",
                "chargingRateUnit": "W",
                "endpointAddress": "string",
                "endpointAddressSet": True,
                "hasPayment": False,
                "ocppTransport": "JSON",
                "soap": False,
                "system": "string",
                "tenantName": "string",
                "voltage": 0,
            }]
            payload = body

        headers = {
            "Api-Key": API_KEY,
            "Platform": PLATFORM,
            "Content-Type": "application/json",
            "Accept": "*/*",
        }
        if TOKEN:
            headers["Authorization"] = f"Bearer {TOKEN}"
            headers["authorization"] = TOKEN
            headers["tenant_uuid"] = TENANT_UUID
            headers["x-tenant-uuid"] = TENANT_UUID
            headers["tenant_pk"] = str(TENANT_PK)
            headers["x-tenant-pk"] = str(TENANT_PK)

        api_result = None
        api_error = None
        api_status = None

        try:
            print(f"[OCPP TEST] {method} {target}")
            r = requests.request(method, target, headers=headers, json=payload, timeout=15)
            print(f"[OCPP TEST] -> {r.status_code}")
            api_status = r.status_code
            try:
                api_result = r.json()
            except:
                api_result = r.text[:500]
            if r.status_code >= 500:
                api_error = f"API error: HTTP {r.status_code} — {api_result}"
        except requests.exceptions.Timeout:
            api_error = "Timeout na requisição para a API Intelbras"
        except Exception as e:
            api_error = str(e)

        # If we got a response, validate it against the response schema
        validation = {"request": {"pass": len(req_errors) == 0, "errors": req_errors}, "response": None}
        if api_result and resp_schema:
            resp_errors = []
            try:
                jsv.validate(api_result, resp_schema)
            except JsValidationError as e:
                resp_errors.append(e.message)
            validation["response"] = {"pass": len(resp_errors) == 0, "errors": resp_errors}

        return self._json_response({
            "action": action,
            "station_id": station_id,
            "testable": True,
            "api_url": api_url,
            "api_method": method,
            "api_status": api_status,
            "api_error": api_error,
            "payload_sent": payload,
            "api_response": api_result,
            "schema_validation": validation,
            "expected_response_sample": _generate_sample_from_schema(resp_schema) if resp_schema else {},
            "response_schema_fields": [{
                "name": f,
                "type": resp_schema.get("properties", {}).get(f, {}).get("type", "unknown"),
                "required": f in resp_schema.get("required", []),
                "enum": resp_schema.get("properties", {}).get(f, {}).get("enum", []),
            } for f in resp_schema.get("properties", {}).keys()] if resp_schema else [],
        })

    def _ocpp_command_test_from_log(self):
        """Testa um comando a partir de logs (similar ao validate mas retorna formato padrao)."""
        from urllib.parse import urlparse, parse_qs
        qs = parse_qs(urlparse(self.path).query)
        file_path = qs.get("file", [None])[0]
        station_id = qs.get("station", [None])[0]
        action = qs.get("action", [None])[0]

        if not file_path or not station_id or not action:
            return self._json_response({"error": "Missing 'file', 'station', or 'action' param"}, 400)
        if not os.path.exists(file_path):
            return self._json_response({"error": f"File not found: {file_path}"}, 404)

        with open(file_path, "r", encoding="utf-8", errors="replace") as f:
            lines = f.readlines()

        messages = self._parse_ocpp_messages(lines, station_id)
        action_msgs = [m for m in messages if m["action"] == action]

        if not action_msgs:
            return self._json_response({
                "error": f"No messages found for action '{action}' on station {station_id}",
                "action": action,
                "station_id": station_id,
                "found": False,
                "testable": False,
            }, 404)

        schemas = _load_ocpp_schemas()
        import jsonschema as jsv
        from jsonschema import ValidationError

        results = []
        for m in action_msgs:
            schema_name = m["action"] if m["direction"] == "Received" else m["action"] + "Response"
            schema = schemas.get(schema_name)
            if not schema:
                results.append({
                    "timestamp": m["timestamp"],
                    "direction": m["direction"],
                    "status": "skipped",
                    "errors": [f"Schema not found: {schema_name}"],
                })
                continue
            try:
                jsv.validate(m["payload"], schema)
                results.append({
                    "timestamp": m["timestamp"],
                    "direction": m["direction"],
                    "status": "pass",
                    "errors": [],
                })
            except ValidationError as e:
                results.append({
                    "timestamp": m["timestamp"],
                    "direction": m["direction"],
                    "status": "fail",
                    "errors": [e.message],
                })

        passed = sum(1 for r in results if r["status"] == "pass")
        failed = sum(1 for r in results if r["status"] == "fail")
        return self._json_response({
            "action": action,
            "station_id": station_id,
            "testable": True,
            "source": "log",
            "total": len(results),
            "pass": passed,
            "fail": failed,
            "skipped": len(results) - passed - failed,
            "details": results,
        })

    def _ocpp_validate_payload(self):
        """Valida um payload contra um schema OCPP."""
        from urllib.parse import urlparse, parse_qs
        qs = parse_qs(urlparse(self.path).query)
        schema_name = qs.get("schema", [None])[0]

        if not schema_name:
            return self._json_response({"error": "Missing 'schema' param"}, 400)

        length = int(self.headers.get("Content-Length", 0) or 0)
        payload = {}
        if length > 0:
            try:
                payload = json.loads(self.rfile.read(length).decode())
            except:
                pass

        schemas = _load_ocpp_schemas()
        schema = schemas.get(schema_name)
        if not schema:
            return self._json_response({"error": f"Schema not found: {schema_name}"}, 404)

        import jsonschema as jsv
        from jsonschema import ValidationError

        errors = []
        try:
            jsv.validate(payload, schema)
        except ValidationError as e:
            errors.append(e.message)

        return self._json_response({
            "schema": schema_name,
            "payload": payload,
            "valid": len(errors) == 0,
            "errors": errors,
            "schema_fields": [{"name": f, "type": schema.get("properties", {}).get(f, {}).get("type"), "required": f in schema.get("required", [])} for f in schema.get("properties", {}).keys()],
        })

    def _json_response(self, data, status=200):
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())

    def _local_logs(self):
        lines = []
        if os.path.exists(LOG_PATH):
            try:
                with open(LOG_PATH, "r", encoding="utf-8", errors="replace") as f:
                    all_lines = f.readlines()
                    lines = all_lines[-1000:]
            except Exception as e:
                print(f"[LOCAL LOGS] Error reading: {e}")
        else:
            print(f"[LOCAL LOGS] File not found: {LOG_PATH}")

        content = "".join(lines)
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(content.encode("utf-8"))

# ===================== OCPP COMMAND DEFINITIONS =====================
# Mapeamento dos comandos OCPP 1.6 para endpoints da API Intelbras
OCPP_API_MAP = {
    # Server-to-Client (comandos que o servidor envia para a estação)
    "Reset":                  {"api": "/api/v1/operations/v1.2/reset", "method": "PUT", "direction": "S->C", "desc": "Reinicia a estação (Hard/Soft)"},
    "ChangeAvailability":     {"api": "/api/v1/operations/v1.2/change_availability", "method": "PUT", "direction": "S->C", "desc": "Altera disponibilidade do conector"},
    "ChangeConfiguration":    {"api": "/api/v1/operations/v1.2/change_configuration", "method": "PUT", "direction": "S->C", "desc": "Altera configuração da estação"},
    "ClearCache":             {"api": "/api/v1/operations/v1.2/clear_cache", "method": "PUT", "direction": "S->C", "desc": "Limpa cache da estação"},
    "RemoteStartTransaction": {"api": "/api/v1/operations/v1.2/remote_start_transaction", "method": "PUT", "direction": "S->C", "desc": "Inicia recarga remotamente"},
    "RemoteStopTransaction":  {"api": "/api/v1/operations/v1.2/remote_stop_transaction", "method": "PUT", "direction": "S->C", "desc": "Para recarga remotamente"},
    "UnlockConnector":        {"api": "/api/v1/operations/v1.2/unlock_connector", "method": "PUT", "direction": "S->C", "desc": "Destrava conector"},
    "GetConfiguration":       {"api": "/api/v1/operations/v1.2/get_configuration", "method": "PUT", "direction": "S->C", "desc": "Obtém configuração da estação"},
    "GetCompositeSchedule":   {"api": "/api/v1/operations/v1.2/get_composite_schedule", "method": "PUT", "direction": "S->C", "desc": "Obtém agendamento composto"},
    "SetChargingProfile":     {"api": "/api/v1/operations/v1.2/set_charging_profile", "method": "PUT", "direction": "S->C", "desc": "Define perfil de recarga"},
    "ClearChargingProfile":   {"api": "/api/v1/operations/v1.2/clear_charging_profile", "method": "PUT", "direction": "S->C", "desc": "Limpa perfil de recarga"},
    "GetDiagnostics":         {"api": "/api/v1/operations/v1.2/get_diagnostics", "method": "PUT", "direction": "S->C", "desc": "Solicita diagnóstico"},
    "UpdateFirmware":         {"api": "/api/v1/operations/v1.2/update_firmware", "method": "PUT", "direction": "S->C", "desc": "Atualiza firmware"},
    "ReserveNow":             {"api": "/api/v1/operations/v1.2/reserve_now", "method": "PUT", "direction": "S->C", "desc": "Reserva conector"},
    "CancelReservation":      {"api": "/api/v1/operations/v1.2/cancel_reservation", "method": "PUT", "direction": "S->C", "desc": "Cancela reserva"},
    "SendLocalList":          {"api": "/api/v1/operations/v1.2/send_local_list", "method": "PUT", "direction": "S->C", "desc": "Envia lista local de autorização"},
    "GetLocalListVersion":    {"api": "/api/v1/operations/v1.2/get_local_list_version", "method": "PUT", "direction": "S->C", "desc": "Obtém versão da lista local"},
    "TriggerMessage":         {"api": "/api/v1/operations/v1.2/trigger_message", "method": "PUT", "direction": "S->C", "desc": "Dispara mensagem específica"},
    "DataTransfer":           {"api": "/api/v1/operations/v1.2/data_transfer", "method": "PUT", "direction": "S->C", "desc": "Transferência de dados"},
}

OCPP_CATEGORIES = {
    "S->C": "Servidor → Estação (Comandos)",
    "C->S": "Estação → Servidor (Notificações)",
}

def _generate_sample_from_schema(schema):
    """Gera um payload de exemplo a partir de um schema JSON."""
    if not isinstance(schema, dict):
        return {}
    schema_type = schema.get("type", "object")
    props = schema.get("properties", {})
    required = schema.get("required", [])
    sample = {}

    for field_name in required:
        field_schema = props.get(field_name, {})
        sample[field_name] = _gen_value(field_schema)
    # Also add non-required fields for completeness
    for field_name, field_schema in props.items():
        if field_name not in sample:
            sample[field_name] = _gen_value(field_schema)

    return sample


def _gen_value(field_schema):
    """Gera valor de exemplo para um campo de schema."""
    if not isinstance(field_schema, dict):
        return None
    t = field_schema.get("type", "string")

    # Check enum first
    enum_vals = field_schema.get("enum")
    if enum_vals and isinstance(enum_vals, list) and len(enum_vals) > 0:
        return enum_vals[0]

    if t == "string":
        fmt = field_schema.get("format", "")
        if fmt == "date-time":
            return datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ")
        if fmt == "uri":
            return "/tmp/diag"
        return "string"
    elif t == "integer":
        return 1
    elif t == "number":
        return 1.0
    elif t == "boolean":
        return True
    elif t == "array":
        items = field_schema.get("items", {})
        return [_gen_value(items)]
    elif t == "object":
        sub_props = field_schema.get("properties", {})
        sub_req = field_schema.get("required", [])
        obj = {}
        for f in sub_req:
            obj[f] = _gen_value(sub_props.get(f, {}))
        for f, s in sub_props.items():
            if f not in obj:
                obj[f] = _gen_value(s)
        return obj
    return None


def _load_ocpp_schemas():
    """Carrega todos os schemas OCPP do diretório."""
    schemas = {}
    if os.path.isdir(OCPP_SCHEMAS_DIR):
        for f in sorted(os.listdir(OCPP_SCHEMAS_DIR)):
            if f.endswith(".json"):
                name = f.replace(".json", "")
                with open(os.path.join(OCPP_SCHEMAS_DIR, f), "r", encoding="utf-8") as sf:
                    try:
                        schemas[name] = json.load(sf)
                    except:
                        pass
    return schemas


# ===================== PROXY HANDLER CONTINUED =====================

class ThreadedServer(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True

def abrir_navegador():
    time.sleep(1)
    webbrowser.open(f"http://localhost:{PORT}")

threading.Thread(target=abrir_navegador, daemon=True).start()

if WITH_BACKEND:
    log_file = open(LOG_PATH, "a", encoding="utf-8")
    log_file.write(f"\n--- Backend iniciado em {time.strftime('%Y-%m-%d %H:%M:%S')} ---\n")
    log_file.flush()
    python_exe = os.path.join(os.path.dirname(DIR), "Monitoramento-Mobility", "venv", "Scripts", "python.exe")
    if not os.path.exists(python_exe):
        python_exe = sys.executable
    try:
        BACKEND_PROC = subprocess.Popen(
            [python_exe, "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "9000"],
            cwd=BACKEND_DIR,
            stdout=log_file,
            stderr=subprocess.STDOUT,
        )
        print(f"Backend OCPP iniciado (PID {BACKEND_PROC.pid}) logs -> {LOG_PATH}")
    except Exception as e:
        print(f"Erro ao iniciar backend: {e}")
        log_file.write(f"Erro: {e}\n")
        log_file.close()

with ThreadedServer(("", PORT), ProxyHandler) as httpd:
    print(f"iMobility rodando em http://localhost:{PORT}")
    print("Proxy ativo: /api/* -> Intelbras API")
    print(f"Logs locais: /api/v1/local/logs <- {LOG_PATH}")
    print("Pressione Ctrl+C para parar.")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        if BACKEND_PROC:
            print("Encerrando backend...")
            BACKEND_PROC.terminate()
            BACKEND_PROC.wait(timeout=5)
