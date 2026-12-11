"""Classificação regional de CEPs (regra existente)."""


def classificar_zona_por_cep_sp(cep_limpo: str) -> str:
    prefixo = int(cep_limpo[:3])
    if 10 <= prefixo <= 15:
        return "Centro"
    if 20 <= prefixo <= 29:
        return "Zona Norte"
    if (30 <= prefixo <= 39) or (80 <= prefixo <= 84):
        return "Zona Leste"
    if (48 <= prefixo <= 49) or prefixo == 58:
        return "Extremo Sul"
    if (40 <= prefixo <= 47) or (56 <= prefixo <= 57):
        return "Zona Sul"
    if 50 <= prefixo <= 55:
        return "Zona Oeste"
    return "Centro"
