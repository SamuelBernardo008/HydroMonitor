// Ponto único de acesso HTTP para o Dashboard e seus hooks.
import { API_URL } from "../config";
export { API_URL };

export function apiFetch(caminho, opcoes = {}) {
  const headers = new Headers(opcoes.headers || {});
  if (!headers.has("Authorization")) {
    try {
      const rawToken = localStorage.getItem("hydrosystem_token");
      const token = rawToken ? rawToken.replace(/^"+|"+$/g, "").trim() : "";
      if (token) {
        headers.set("Authorization", `Bearer ${token}`);
      }
    } catch {
      // Ignora bloqueio de storage em modo privado restrito
    }
  }

  return fetch(`${API_URL}${caminho}`, {
    ...opcoes,
    headers,
  });
}