from config import DISTANCIA_CHEIO_CM, LIMIAR_MUDANCA_DISTANCIA_CM, LIMIAR_MUDANCA_LUZ


def calcular_percentual_reservatorio(distancia_cm: float, profundidade_cm: float, nivel: int) -> int:
    if nivel == 0 or profundidade_cm <= DISTANCIA_CHEIO_CM:
        return 0
    faixa_util = profundidade_cm - DISTANCIA_CHEIO_CM
    bruto = ((profundidade_cm - distancia_cm) / faixa_util) * 100.0
    return max(0, min(100, round(bruto)))


def houve_mudanca_brusca(ultimo_registro, nova_distancia, nova_luz, novo_nivel, novo_alarme, novo_manual, novo_servo):
    if ultimo_registro is None:
        return True

    ult_dist = float(ultimo_registro["distancia_cm"] or 0)
    ult_luz = int(ultimo_registro["luz"] or 0)
    ult_nivel = int(ultimo_registro["nivel"] or 0)
    ult_alarme = 1 if ultimo_registro["alarme_silenciado"] else 0
    ult_manual = 1 if ultimo_registro["modo_manual"] else 0
    ult_servo = int(ultimo_registro["servo_angulo"] or 0)

    if abs(nova_distancia - ult_dist) >= LIMIAR_MUDANCA_DISTANCIA_CM:
        return True
    if novo_nivel != ult_nivel:
        return True

    tampa_antes = ult_luz > 200
    tampa_agora = nova_luz > 200
    if tampa_antes != tampa_agora or abs(nova_luz - ult_luz) >= LIMIAR_MUDANCA_LUZ:
        return True

    if novo_servo != ult_servo or novo_alarme != ult_alarme or novo_manual != ult_manual:
        return True

    return False
