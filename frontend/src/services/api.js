// Ponto único de acesso HTTP para o Dashboard e seus hooks.
import { API_URL } from "../config";
export { API_URL };

export function apiFetch(caminho, opcoes) {
  return fetch(`${API_URL}${caminho}`, opcoes);
}
