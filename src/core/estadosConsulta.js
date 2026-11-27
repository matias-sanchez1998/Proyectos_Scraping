// Reglas puras, verificables sin acceder a las prestadoras.
export function ecogasSinDeuda(texto, filas) {
  const t = String(texto || '').normalize('NFD').replace(/\p{Diacritic}/gu,'').replace(/\s+/g,' ').toLowerCase();
  const aviso = /estas al dia[!¡.\s]*no tienes deuda/.test(t);
  const saldo = /estado de cuenta\s*\$\s*0[,.]00\s*sin deuda/.test(t);
  return aviso && saldo && (!filas || filas.length === 0);
}
export function verificacionSeguridad(texto) {
  return /performing security verification|verify you are human|checking your browser|just a moment|verifica que eres humano|verificaci[oó]n de seguridad/i.test(String(texto || ''));
}
export function errorSeguridad() { const e = new Error('Verificación de seguridad de EDEMSA: requiere revisión manual.'); e.code='SEGURIDAD'; return e; }
export function errorPermanente(e) { return e?.code === 'SEGURIDAD' || /NIC debe contener|NIC inv[aá]lido/i.test(e?.message || ''); }
export function cuentaAysamValida(cuenta) { return /^\d+-\d+-\d+-\d+$/.test(String(cuenta || '').trim()); }
