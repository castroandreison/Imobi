import asyncio
import json
import random
import time
import uuid
import websockets
from datetime import datetime, timezone

CHARGE_BOX_ID = "TESTE001"
WS_URL = f"wss://cs-test.intelbras-cve-pro.com.br/ocpp/{CHARGE_BOX_ID}"
SUB_PROTOCOL = "ocpp1.6"

PING_INTERVAL = 30
METER_INTERVAL = 60
STATUS_INTERVAL = 120

connector = {
    "id": 1,
    "status": "Available",
    "errorCode": "NoError",
    "transaction_id": None,
    "meter_kwh": 0.0,
}


def log(msg):
    ts = datetime.now(timezone.utc).strftime("%H:%M:%S.%f")[:12]
    print(f"[{ts}] {msg}")


def now_str():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def make_call(action, payload):
    msg_id = str(uuid.uuid4())
    return json.dumps([2, msg_id, action, payload]), msg_id


def make_result(msg_id, payload):
    return json.dumps([3, msg_id, payload])


def make_error(msg_id, error_code, desc):
    return json.dumps([4, msg_id, error_code, desc, {}])


async def handle_call(msg_id, action, payload, ws):
    log(f"<<< {action} {json.dumps(payload)}")

    if action == "Reset":
        rtype = payload.get("type", "Hard")
        log(f"Reset {rtype} recebido - simulando reinicializacao...")
        await ws.send(make_result(msg_id, {"status": "Accepted"}))
        await asyncio.sleep(1)
        log("Estacao reiniciando...")
        return "reconnect"

    elif action == "Heartbeat":
        return await ws.send(make_result(msg_id, {"currentTime": now_str()}))

    elif action == "BootNotification":
        return await ws.send(make_result(msg_id, {
            "status": "Accepted",
            "currentTime": now_str(),
            "interval": 60,
        }))

    elif action == "StatusNotification":
        return await ws.send(make_result(msg_id, {}))

    elif action == "GetConfiguration":
        return await ws.send(make_result(msg_id, {
            "configurationKey": [
                {"key": "HeartbeatInterval", "value": str(PING_INTERVAL), "readonly": False},
                {"key": "MeterValueSampleInterval", "value": str(METER_INTERVAL), "readonly": False},
                {"key": "NumberOfConnectors", "value": "1", "readonly": True},
                {"key": "ConnectionTimeOut", "value": "30", "readonly": False},
            ],
            "unknownKey": [],
        }))

    elif action == "ChangeConfiguration":
        log(f"Config alterada: {payload}")
        return await ws.send(make_result(msg_id, {"status": "Accepted"}))

    elif action == "RemoteStartTransaction":
        connector["status"] = "Charging"
        connector["transaction_id"] = random.randint(1000, 9999)
        connector["meter_kwh"] = 0.0
        log(f"Transacao {connector['transaction_id']} iniciada")
        return await ws.send(make_result(msg_id, {"status": "Accepted"}))

    elif action == "RemoteStopTransaction":
        if connector["transaction_id"] == payload.get("transactionId"):
            connector["status"] = "Available"
            log(f"Transacao {connector['transaction_id']} encerrada")
            connector["transaction_id"] = None
            return await ws.send(make_result(msg_id, {"status": "Accepted"}))
        return await ws.send(make_result(msg_id, {"status": "Rejected"}))

    elif action == "UnlockConnector":
        connector["status"] = "Available"
        return await ws.send(make_result(msg_id, {"status": "Unlocked"}))

    elif action == "GetDiagnostics":
        return await ws.send(make_result(msg_id, {"fileName": f"diag_{CHARGE_BOX_ID}.log"}))

    elif action == "UpdateFirmware":
        log(f"Firmware update iniciado: {payload.get('location', '')}")
        return await ws.send(make_result(msg_id, {}))

    elif action == "ReserveNow":
        connector["status"] = "Reserved"
        return await ws.send(make_result(msg_id, {"status": "Accepted"}))

    elif action == "CancelReservation":
        connector["status"] = "Available"
        return await ws.send(make_result(msg_id, {"status": "Accepted"}))

    elif action == "ClearCache":
        return await ws.send(make_result(msg_id, {"status": "Accepted"}))

    elif action == "SetChargingProfile":
        return await ws.send(make_result(msg_id, {"status": "Accepted"}))

    elif action == "ClearChargingProfile":
        return await ws.send(make_result(msg_id, {"status": "Accepted"}))

    elif action == "GetCompositeSchedule":
        return await ws.send(make_result(msg_id, {
            "status": "Accepted",
            "chargingSchedule": {
                "chargingRateUnit": "W",
                "chargingSchedulePeriod": [
                    {"startPeriod": 0, "limit": 22000}
                ],
            },
        }))

    elif action == "TriggerMessage":
        requested = payload.get("requestedMessage", "")
        if requested == "MeterValues":
            await send_meter_values(ws)
        elif requested == "StatusNotification":
            await send_status_notification(ws)
        elif requested == "BootNotification":
            _, mid = make_call("BootNotification", {})
            await handle_call(mid, "BootNotification", {}, ws)
        return await ws.send(make_result(msg_id, {"status": "Accepted"}))

    elif action == "DataTransfer":
        return await ws.send(make_result(msg_id, {"status": "Accepted"}))

    elif action == "GetLocalListVersion":
        return await ws.send(make_result(msg_id, {"localListVersion": 0}))

    elif action == "SendLocalList":
        return await ws.send(make_result(msg_id, {"status": "Accepted"}))

    elif action == "ChangeAvailability":
        connector["status"] = payload.get("type", "Inoperative")
        return await ws.send(make_result(msg_id, {"status": "Accepted"}))

    else:
        log(f"Comando desconhecido: {action}")
        return await ws.send(make_error(msg_id, "NotSupported", f"Action {action} not implemented"))


async def send_boot_notification(ws):
    payload = {
        "chargePointModel": "SimuladorIntelbras",
        "chargePointSerialNumber": CHARGE_BOX_ID,
        "chargePointVendor": "Intelbras",
        "firmwareVersion": "1.0.0",
    }
    msg, mid = make_call("BootNotification", payload)
    log(f">>> BootNotification")
    await ws.send(msg)


async def send_heartbeat(ws):
    msg, mid = make_call("Heartbeat", {})
    await ws.send(msg)


async def send_status_notification(ws):
    payload = {
        "connectorId": connector["id"],
        "status": connector["status"],
        "errorCode": connector["errorCode"],
        "timestamp": now_str(),
    }
    msg, mid = make_call("StatusNotification", payload)
    await ws.send(msg)


async def send_meter_values(ws):
    connector["meter_kwh"] += round(random.uniform(0.01, 0.5), 3)
    payload = {
        "connectorId": connector["id"],
        "transactionId": connector["transaction_id"] or 0,
        "meterValue": [{
            "timestamp": now_str(),
            "sampledValue": [{
                "value": str(connector["meter_kwh"]),
                "measurand": "Energy.Active.Import.Register",
                "unit": "kWh",
            }],
        }],
    }
    msg, mid = make_call("MeterValues", payload)
    await ws.send(msg)


async def periodic_tasks(ws):
    boot_sent = False
    while True:
        try:
            if not boot_sent:
                await send_boot_notification(ws)
                boot_sent = True
            await asyncio.sleep(PING_INTERVAL)
            await send_heartbeat(ws)
        except websockets.exceptions.ConnectionClosed:
            break
        except Exception as e:
            log(f"Erro task periodica: {e}")
            break


async def periodic_meter(ws):
    await asyncio.sleep(5)
    while True:
        try:
            await asyncio.sleep(METER_INTERVAL)
            await send_meter_values(ws)
        except websockets.exceptions.ConnectionClosed:
            break
        except:
            break


async def periodic_status(ws):
    await asyncio.sleep(3)
    while True:
        try:
            await asyncio.sleep(STATUS_INTERVAL)
            await send_status_notification(ws)
        except websockets.exceptions.ConnectionClosed:
            break
        except:
            break


async def handle_json_message(msg, ws):
    title = msg.get("title", "")
    log(f"<<< (JSON) {title}")

    if title == "station:connector:start_transaction":
        connector["status"] = "Charging"
        connector["transaction_id"] = random.randint(1000, 9999)
        connector["meter_kwh"] = 0.0
        resp = {
            "connector": {"id": connector["id"]},
            "status": "Accepted",
            "title": "station:connector:start_transaction",
            "transaction_id": connector["transaction_id"],
        }
        await ws.send(json.dumps(resp))
        log(f">>> Transacao {connector['transaction_id']} iniciada")

    elif title == "station:connector:stop_transaction":
        tid = msg.get("id", connector["transaction_id"])
        resp = {
            "connector": {"id": connector["id"]},
            "status": "Accepted",
            "title": "station:connector:stop_transaction",
            "transaction_id": tid,
            "warning": None,
            "energy": round(connector["meter_kwh"] * 1000),
            "energy_human_readable": f"{connector['meter_kwh']:.2f} kWh",
            "duration": random.randint(60, 3600),
            "duration_human_readable": ":00:30:00",
            "is_paid": True,
            "payment_charge_type_income": "KWH",
            "income": round(connector["meter_kwh"] * 0.89, 3),
            "income_human_readable": f"R$ {connector['meter_kwh'] * 0.89:.2f}",
        }
        connector["status"] = "Available"
        connector["transaction_id"] = None
        await ws.send(json.dumps(resp))
        log(f">>> Transacao {tid} encerrada")

    elif title == "station:connector:status_notification":
        resp = {
            "connector": {"id": connector["id"]},
            "station": 294,
            "status": connector["status"],
            "title": "station:connector:status_notification",
            "type": "status_notification",
        }
        await ws.send(json.dumps(resp))

    elif title == "station:connector:meter_values":
        connector["meter_kwh"] += round(random.uniform(0.01, 0.5), 3)
        resp = {
            "charge_data": {
                "consumed_energy_kWh": connector["meter_kwh"],
                "income": round(connector["meter_kwh"] * 0.89, 3),
                "income_human_readable": f"R$ {connector['meter_kwh'] * 0.89:.2f}",
                "kms_charged": round(connector["meter_kwh"] * 6, 1),
                "percentage": min(100, int(connector["meter_kwh"] * 10)),
                "target": {"km": 6, "kwh": 1, "is_full": False},
                "time_in_seconds": random.randint(60, 3600),
                "power_kW": round(random.uniform(2.0, 7.0), 1),
                "battery_percentage": min(100, int(connector["meter_kwh"] * 10)),
            },
            "timestamp": int(time.time() * 1000),
            "title": "station:connector:meter_values",
            "type": "meter.values",
            "transaction_id": connector["transaction_id"] or 0,
        }
        await ws.send(json.dumps(resp))

    elif title == "station:connector:get_current_transaction":
        if connector["transaction_id"]:
            resp = {
                "type": "current_transaction",
                "title": "station:connector:get_current_transaction",
                "connector_id": connector["id"],
                "meter_values_message": {
                    "type": "meter.values",
                    "title": "station:connector:meter_values",
                    "timestamp": int(time.time() * 1000),
                    "charge_data": {
                        "target": {"km": 6, "kwh": 1},
                        "percentage": min(100, int(connector["meter_kwh"] * 10)),
                        "time_in_seconds": random.randint(60, 3600),
                        "consumed_energy_kWh": connector["meter_kwh"],
                        "kms_charged": round(connector["meter_kwh"] * 6, 1),
                        "cost": round(connector["meter_kwh"] * 0.89, 3),
                        "cost_human_readable": f"R$ {connector['meter_kwh'] * 0.89:.2f}",
                        "power_kW": round(random.uniform(2.0, 7.0), 1),
                        "battery_percentage": min(100, int(connector["meter_kwh"] * 10)),
                    },
                },
                "active_transaction": True,
            }
        else:
            resp = {
                "type": "current_transaction",
                "title": "station:connector:get_current_transaction",
                "connector_id": -1,
                "meter_values_message": None,
                "active_transaction": False,
            }
        await ws.send(json.dumps(resp))

    elif title == "station:connector:reserve_now":
        connector["status"] = "Reserved"
        resp = {
            "connector": {"id": connector["id"]},
            "status": "Accepted",
            "title": "station:connector:reserve_now",
        }
        await ws.send(json.dumps(resp))

    else:
        log(f"JSON desconhecido: {title}")
        await ws.send(json.dumps({"title": title, "error": "NotSupported"}))


async def run():
    while True:
        try:
            log(f"Conectando a {WS_URL} ...")
            async with websockets.connect(
                WS_URL,
                subprotocols=[SUB_PROTOCOL],
                ping_interval=30,
                ping_timeout=10,
            ) as ws:
                log("CONECTADO")
                log(f"Subprotocolo: {ws.subprotocol}")

                tasks = [
                    asyncio.create_task(periodic_tasks(ws)),
                    asyncio.create_task(periodic_meter(ws)),
                    asyncio.create_task(periodic_status(ws)),
                ]

                async for raw in ws:
                    try:
                        msg = json.loads(raw)
                    except json.JSONDecodeError:
                        log(f"Mensagem invalida: {raw[:100]}")
                        continue

                    if isinstance(msg, list) and len(msg) >= 2:
                        msg_type = msg[0]
                        if msg_type == 2:
                            msg_id = msg[1]
                            action = msg[2]
                            payload = msg[3] if len(msg) > 3 else {}
                            result = await handle_call(msg_id, action, payload, ws)
                            if result == "reconnect":
                                break
                        elif msg_type == 3:
                            log(f"Resultado recebido: {raw[:100]}")
                        elif msg_type == 4:
                            log(f"Erro recebido: {raw[:100]}")
                        else:
                            log(f"Tipo OCPP desconhecido: {raw[:100]}")
                    elif isinstance(msg, dict):
                        log(f"Mensagem JSON recebida: {raw[:200]}")
                        result = await handle_json_message(msg, ws)
                        if result == "reconnect":
                            break
                    else:
                        log(f"Formato invalido: {raw[:100]}")

                for t in tasks:
                    t.cancel()
                await asyncio.gather(*tasks, return_exceptions=True)

        except websockets.exceptions.ConnectionClosedError as e:
            log(f"Conexao fechada ({e.code}). Reconectando em 5s...")
        except OSError as e:
            log(f"Erro de conexao: {e}. Reconectando em 10s...")
        except Exception as e:
            log(f"Erro: {e}. Reconectando em 10s...")

        await asyncio.sleep(5)


if __name__ == "__main__":
    print("=" * 48)
    print(f"  Estacao Simulada OCPP 1.6")
    print(f"  ChargeBoxId: {CHARGE_BOX_ID}")
    print(f"  URL: {WS_URL}")
    print("=" * 48)
    asyncio.run(run())
