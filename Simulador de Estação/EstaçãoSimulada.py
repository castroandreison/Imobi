import asyncio
import logging
from datetime import datetime, timezone

import websockets

from ocpp.routing import on
from ocpp.v16 import ChargePoint as ChargePointBase
from ocpp.v16 import call
from ocpp.v16 import call_result
from ocpp.v16.enums import Action, RegistrationStatus


logging.basicConfig(level=logging.INFO)


# =====================================================
# CONFIGURAÇÃO DA ESTAÇÃO
# =====================================================

CHARGE_POINT_ID = "TESTE001"

URL = (
    "wss://cs-test.intelbras-cve-pro.com.br/"
    "ocpp/"
    + CHARGE_POINT_ID
)


VENDOR = "Intelbras"
MODEL = "EVE-SIMULADOR"


# =====================================================
# CLASSE DA ESTAÇÃO
# =====================================================

class Estacao(ChargePointBase):


    # -------------------------------------------------
    # COMANDO REMOTO START
    # -------------------------------------------------

    @on(Action.remote_start_transaction)
    async def remote_start_transaction(
            self,
            id_tag,
            connector_id
    ):

        logging.info(
            "RemoteStart recebido: %s",
            id_tag
        )


        return call_result.RemoteStartTransactionPayload(
            status="Accepted"
        )


    # -------------------------------------------------
    # COMANDO REMOTO STOP
    # -------------------------------------------------

    @on(Action.remote_stop_transaction)
    async def remote_stop_transaction(
            self,
            transaction_id
    ):

        logging.info(
            "RemoteStop recebido"
        )


        return call_result.RemoteStopTransactionPayload(
            status="Accepted"
        )


    # -------------------------------------------------
    # BOOT
    # -------------------------------------------------

    async def boot(self):

        request = call.BootNotificationPayload(

            charge_point_model=MODEL,

            charge_point_vendor=VENDOR

        )


        response = await self.call(request)


        logging.info(
            "BOOT STATUS: %s",
            response.status
        )


        logging.info(
            "INTERVALO HEARTBEAT: %s",
            response.interval
        )


    # -------------------------------------------------
    # STATUS
    # -------------------------------------------------

    async def enviar_status(
            self,
            status
    ):


        request = call.StatusNotificationPayload(

            connector_id=1,

            error_code="NoError",

            status=status

        )


        await self.call(request)


        logging.info(
            "STATUS enviado: %s",
            status
        )



    # -------------------------------------------------
    # HEARTBEAT
    # -------------------------------------------------

    async def heartbeat(self):

        while True:

            await asyncio.sleep(60)


            response = await self.call(
                call.HeartbeatPayload()
            )


            logging.info(
                "Heartbeat: %s",
                response.current_time
            )



    # -------------------------------------------------
    # MEDIÇÃO
    # -------------------------------------------------

    async def enviar_medicao(self):

        energia = 0


        while True:

            await asyncio.sleep(10)


            energia += 100


            valor = call.MeterValuesPayload(

                connector_id=1,

                meter_value=[

                    {

                        "timestamp":
                        datetime.now(
                            timezone.utc
                        ).isoformat(),

                        "sampledValue":[

                            {

                                "value":
                                str(energia),

                                "unit":
                                "Wh"

                            }

                        ]

                    }

                ]

            )


            await self.call(valor)


            logging.info(
                "Energia enviada: %s Wh",
                energia
            )



# =====================================================
# MAIN
# =====================================================

async def main():


    logging.info(
        "Conectando:"
    )

    logging.info(URL)



    async with websockets.connect(

        URL,

        subprotocols=[
            "ocpp1.6"
        ]

    ) as ws:


        estacao = Estacao(

            CHARGE_POINT_ID,

            ws

        )


        logging.info(
            "ESTAÇÃO ONLINE"
        )


        await estacao.boot()


        await estacao.enviar_status(
            "Available"
        )


        asyncio.create_task(
            estacao.heartbeat()
        )


        asyncio.create_task(
            estacao.enviar_medicao()
        )


        await estacao.start()



if __name__ == "__main__":

    asyncio.run(main())
