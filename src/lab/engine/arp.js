// Caché ARP de los routers (vive mientras la página está abierta, como en Packet Tracer).
// El primer paquete que un router tiene que reenviar hacia un vecino que todavía no está en su
// tabla ARP se descarta mientras pregunta: por eso el primer ping a través de routers pierde uno.
const caches = new WeakMap();
export function arpCache(topo) {
  let c = caches.get(topo);
  if (!c) { c = new Set(); caches.set(topo, c); }
  return c;
}
// Lo que los routers ya aprendieron por su cuenta: vecinos de OSPF/RIP/EIGRP y el camino del DHCP relay
function prime(topo, sim) {
  const c = arpCache(topo);
  for (const [id, list] of sim.dynInfo?.nbrs || []) for (const n of list) c.add(`${id}|${n.ip}`);
  for (const k of sim.arpSeed || []) c.add(k);
}
// Devuelve true si algún router del camino de ida tuvo que hacer ARP (y lo anota para la próxima)
export function arpMiss(topo, sim, run) {
  prime(topo, sim);
  const c = arpCache(topo);
  let miss = false;
  for (const h of run.hops || []) {
    if (h.pkt?.reply || !h.nh) continue;
    if (!sim.l3of(sim.dev.get(h.from))) continue;
    const k = `${h.from}|${h.nh}`;
    if (!c.has(k)) { miss = true; c.add(k); }
  }
  return miss;
}
