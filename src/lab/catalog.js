// Catálogo de equipos del laboratorio: modelos reales con sus puertos, rol (ícono) y valores por defecto.
// type = cómo lo simula el motor (router | switch | ap | pc | server | isp)
// vendor = dialecto de configuración (mikrotik → RouterOS, cisco → IOS, tplink → JetStream, generic)
const R = (a, b, f) => Array.from({ length: b - a + 1 }, (_, i) => f(a + i));
const eth = (n, p = 'ether') => R(1, n, (i) => `${p}${i}`);

export const CATEGORIES = [
  { id: 'router', name: 'Routers' },
  { id: 'firewall', name: 'Firewalls' },
  { id: 'switch', name: 'Switches' },
  { id: 'ap', name: 'Wi-Fi' },
  { id: 'end', name: 'Terminales' },
  { id: 'server', name: 'Servidores' },
  { id: 'wan', name: 'Internet / WAN' },
];

export const CATALOG = [
  // ---------- Routers MikroTik ----------
  { id: 'mt-hex', cat: 'router', type: 'router', vendor: 'mikrotik', role: 'router', label: 'MikroTik hEX', sub: 'RB750Gr3 · 5 GbE', ports: eth(5) },
  { id: 'mt-hap-ax2', cat: 'router', type: 'router', vendor: 'mikrotik', role: 'router', label: 'MikroTik hAP ax²', sub: '5 GbE + Wi-Fi 6', ports: eth(5) },
  { id: 'mt-hap-ax3', cat: 'router', type: 'router', vendor: 'mikrotik', role: 'router', label: 'MikroTik hAP ax³', sub: '4 GbE + 2.5G + Wi-Fi 6', ports: eth(5) },
  { id: 'mt-rb4011', cat: 'router', type: 'router', vendor: 'mikrotik', role: 'router', label: 'MikroTik RB4011', sub: '10 GbE + SFP+', ports: [...eth(10), 'sfp-sfpplus1'] },
  { id: 'mt-rb5009', cat: 'router', type: 'router', vendor: 'mikrotik', role: 'router', label: 'MikroTik RB5009', sub: '7 GbE + 2.5G + SFP+', ports: [...eth(8), 'sfp-sfpplus1'] },
  { id: 'mt-l009', cat: 'router', type: 'router', vendor: 'mikrotik', role: 'router', label: 'MikroTik L009', sub: '8 GbE + SFP', ports: [...eth(8), 'sfp1'] },
  { id: 'mt-ccr2004', cat: 'router', type: 'router', vendor: 'mikrotik', role: 'router', label: 'MikroTik CCR2004-16G-2S+', sub: '16 GbE + 2 SFP+', ports: [...eth(16), 'sfp-sfpplus1', 'sfp-sfpplus2'] },
  { id: 'mt-ccr2116', cat: 'router', type: 'router', vendor: 'mikrotik', role: 'router', label: 'MikroTik CCR2116-12G-4S+', sub: '13 GbE + 4 SFP+', ports: [...eth(13), ...R(1, 4, (i) => `sfp-sfpplus${i}`)] },
  { id: 'mt-chr', cat: 'router', type: 'router', vendor: 'mikrotik', role: 'router', label: 'MikroTik CHR', sub: 'RouterOS virtual · 4 ether', ports: eth(4) },
  // ---------- Routers Cisco ----------
  { id: 'cs-1941', cat: 'router', type: 'router', vendor: 'cisco', role: 'router', label: 'Cisco 1941', sub: 'ISR G2 · 2 GbE + HWIC-2T', ports: ['Gi0/0', 'Gi0/1', 'Se0/0/0', 'Se0/0/1'] },
  { id: 'cs-2911', cat: 'router', type: 'router', vendor: 'cisco', role: 'router', label: 'Cisco 2911', sub: 'ISR G2 · 3 GbE + HWIC-2T', ports: ['Gi0/0', 'Gi0/1', 'Gi0/2', 'Se0/0/0', 'Se0/0/1'] },
  { id: 'cs-isr4321', cat: 'router', type: 'router', vendor: 'cisco', role: 'router', label: 'Cisco ISR 4321', sub: '2 GbE', ports: ['Gi0/0/0', 'Gi0/0/1'] },
  { id: 'cs-isr4331', cat: 'router', type: 'router', vendor: 'cisco', role: 'router', label: 'Cisco ISR 4331', sub: '3 GbE', ports: ['Gi0/0/0', 'Gi0/0/1', 'Gi0/0/2'] },
  { id: 'cs-generic', cat: 'router', type: 'router', vendor: 'cisco', role: 'router', label: 'Cisco (genérico)', sub: '4 GbE · Gi0/0–0/3', ports: ['Gi0/0', 'Gi0/1', 'Gi0/2', 'Gi0/3'] },
  { id: 'cs-1841', cat: 'router', type: 'router', vendor: 'cisco', role: 'router', label: 'Cisco 1841', sub: 'ISR · 2 FE (clásico de Packet Tracer)', ports: ['Fa0/0', 'Fa0/1'] },
  { id: 'cs-2811', cat: 'router', type: 'router', vendor: 'cisco', role: 'router', label: 'Cisco 2811', sub: 'ISR · 2 FE', ports: ['Fa0/0', 'Fa0/1'] },
  { id: 'cs-2901', cat: 'router', type: 'router', vendor: 'cisco', role: 'router', label: 'Cisco 2901', sub: 'ISR G2 · 2 GbE + HWIC-2T', ports: ['Gi0/0', 'Gi0/1', 'Se0/0/0', 'Se0/0/1'] },
  { id: 'cs-819', cat: 'router', type: 'router', vendor: 'cisco', role: 'router', label: 'Cisco 819', sub: '1 GbE WAN + 4 FE', ports: ['Gi0', 'Fa0', 'Fa1', 'Fa2', 'Fa3'] },
  { id: 'cs-ir1101', cat: 'router', type: 'router', vendor: 'cisco', role: 'router', label: 'Cisco IR1101', sub: 'industrial · 1 GbE + 4 FE', ports: ['Gi0/0/0', 'Fa0/0/1', 'Fa0/0/2', 'Fa0/0/3', 'Fa0/0/4'] },
  // ---------- Otros routers (configuración en lenguaje RouterOS como referencia) ----------
  { id: 'ubnt-erx', cat: 'router', type: 'router', vendor: 'generic', role: 'router', label: 'Ubiquiti EdgeRouter X', sub: '5 GbE (EdgeOS)', ports: R(0, 4, (i) => `eth${i}`) },
  { id: 'ubnt-ucg', cat: 'router', type: 'router', vendor: 'generic', role: 'router', label: 'UniFi Cloud Gateway Ultra', sub: '4 LAN + 1 WAN', ports: ['wan', 'lan1', 'lan2', 'lan3', 'lan4'] },
  { id: 'tp-er605', cat: 'router', type: 'router', vendor: 'generic', role: 'router', label: 'TP-Link ER605', sub: 'Omada · multi-WAN', ports: R(1, 5, (i) => `port${i}`) },
  { id: 'home-router', cat: 'router', type: 'router', vendor: 'generic', role: 'router', label: 'Router hogareño', sub: 'WAN + 4 LAN', ports: ['wan', 'lan1', 'lan2', 'lan3', 'lan4'] },
  // ---------- Firewalls ----------
  { id: 'fg-60f', cat: 'firewall', type: 'router', vendor: 'generic', role: 'firewall', label: 'FortiGate 60F', sub: 'wan1/wan2/dmz + 5 internal', ports: ['wan1', 'wan2', 'dmz', ...R(1, 5, (i) => `internal${i}`)] },
  { id: 'fg-40f', cat: 'firewall', type: 'router', vendor: 'generic', role: 'firewall', label: 'FortiGate 40F', sub: 'wan + 3 lan', ports: ['wan', 'lan1', 'lan2', 'lan3'] },
  { id: 'pfsense', cat: 'firewall', type: 'router', vendor: 'generic', role: 'firewall', label: 'pfSense', sub: '4 puertos igb', ports: R(0, 3, (i) => `igb${i}`) },
  { id: 'opnsense', cat: 'firewall', type: 'router', vendor: 'generic', role: 'firewall', label: 'OPNsense', sub: '4 puertos igc', ports: R(0, 3, (i) => `igc${i}`) },
  { id: 'sophos-xgs', cat: 'firewall', type: 'router', vendor: 'generic', role: 'firewall', label: 'Sophos XGS 87', sub: '5 puertos', ports: R(1, 5, (i) => `Port${i}`) },
  { id: 'mt-fw', cat: 'firewall', type: 'router', vendor: 'mikrotik', role: 'firewall', label: 'MikroTik como firewall', sub: 'RouterOS · 5 ether', ports: eth(5) },
  { id: 'cs-asa5505', cat: 'firewall', type: 'router', vendor: 'generic', role: 'firewall', label: 'Cisco ASA 5505', sub: '8 puertos · reglas como referencia', ports: R(0, 7, (i) => `Et0/${i}`) },
  { id: 'cs-asa5506', cat: 'firewall', type: 'router', vendor: 'generic', role: 'firewall', label: 'Cisco ASA 5506-X', sub: '8 GbE · reglas como referencia', ports: R(1, 8, (i) => `Gi1/${i}`) },
  // ---------- Switches Cisco ----------
  { id: 'cs-2950', cat: 'switch', type: 'switch', vendor: 'cisco', role: 'switch', label: 'Cisco Catalyst 2950-24', sub: '24 FE + 2 GbE', ports: [...R(1, 24, (i) => `Fa0/${i}`), 'Gi0/1', 'Gi0/2'] },
  { id: 'cs-2960', cat: 'switch', type: 'switch', vendor: 'cisco', role: 'switch', label: 'Cisco Catalyst 2960-24TT', sub: '24 FE + 2 GbE', ports: [...R(1, 24, (i) => `Fa0/${i}`), 'Gi0/1', 'Gi0/2'] },
  { id: 'cs-2960x', cat: 'switch', type: 'switch', vendor: 'cisco', role: 'switch', label: 'Cisco Catalyst 2960X-48', sub: '48 GbE + 4 SFP', ports: R(1, 52, (i) => `Gi1/0/${i}`) },
  { id: 'cs-3560', l3: true, cat: 'switch', type: 'switch', vendor: 'cisco', role: 'switch', label: 'Cisco Catalyst 3560-24PS', sub: '24 FE PoE + 2 GbE', ports: [...R(1, 24, (i) => `Fa0/${i}`), 'Gi0/1', 'Gi0/2'] },
  { id: 'cs-9200', l3: true, cat: 'switch', type: 'switch', vendor: 'cisco', role: 'switch', label: 'Cisco Catalyst 9200-24T', sub: '24 GbE + 4 uplinks', ports: [...R(1, 24, (i) => `Gi1/0/${i}`), ...R(1, 4, (i) => `Gi1/1/${i}`)] },
  { id: 'cs-3650', l3: true, cat: 'switch', type: 'switch', vendor: 'cisco', role: 'switch', label: 'Cisco Catalyst 3650-24PS', sub: '24 GbE PoE + 4 uplinks', ports: [...R(1, 24, (i) => `Gi1/0/${i}`), ...R(1, 4, (i) => `Gi1/1/${i}`)] },
  { id: 'cs-ie2000', cat: 'switch', type: 'switch', vendor: 'cisco', role: 'switch', label: 'Cisco IE 2000', sub: 'industrial · 8 FE + 2 GbE', ports: [...R(1, 8, (i) => `Fa1/${i}`), 'Gi1/1', 'Gi1/2'] },
  // ---------- Switches TP-Link ----------
  { id: 'tp-sg3428', l3: true, cat: 'switch', type: 'switch', vendor: 'tplink', role: 'switch', label: 'TP-Link TL-SG3428', sub: 'JetStream · 24 GbE + 4 SFP', ports: R(1, 28, (i) => `Gi1/0/${i}`) },
  { id: 'tp-sg3210', cat: 'switch', type: 'switch', vendor: 'tplink', role: 'switch', label: 'TP-Link TL-SG3210', sub: 'JetStream · 8 GbE + 2 SFP', ports: R(1, 10, (i) => `Gi1/0/${i}`) },
  { id: 'tp-sg2210p', cat: 'switch', type: 'switch', vendor: 'tplink', role: 'switch', label: 'TP-Link TL-SG2210P', sub: '8 GbE PoE + 2 SFP', ports: R(1, 10, (i) => `Gi1/0/${i}`) },
  { id: 'tp-sg108e', cat: 'switch', type: 'switch', vendor: 'generic', role: 'switch', label: 'TP-Link TL-SG108E', sub: 'Easy Smart · 8 GbE', ports: R(1, 8, (i) => `p${i}`) },
  // ---------- Otros switches ----------
  { id: 'mt-crs326', cat: 'switch', type: 'switch', vendor: 'generic', role: 'switch', label: 'MikroTik CRS326-24G-2S+', sub: '24 GbE + 2 SFP+', ports: [...eth(24), 'sfp-sfpplus1', 'sfp-sfpplus2'] },
  { id: 'mt-css610', cat: 'switch', type: 'switch', vendor: 'generic', role: 'switch', label: 'MikroTik CSS610-8G-2S+', sub: '8 GbE + 2 SFP+', ports: [...eth(8), 'sfp-sfpplus1', 'sfp-sfpplus2'] },
  { id: 'ubnt-usw24', cat: 'switch', type: 'switch', vendor: 'generic', role: 'switch', label: 'UniFi USW-24', sub: '24 GbE + 2 SFP', ports: [...R(1, 24, (i) => `Port ${i}`.replace(' ', '')), 'SFP1', 'SFP2'] },
  { id: 'ubnt-usw-lite8', cat: 'switch', type: 'switch', vendor: 'generic', role: 'switch', label: 'UniFi USW-Lite-8-PoE', sub: '8 GbE (4 PoE)', ports: R(1, 8, (i) => `Port${i}`) },
  { id: 'aruba-2530', cat: 'switch', type: 'switch', vendor: 'generic', role: 'switch', label: 'HPE Aruba 2530-24G', sub: '24 GbE + 4 SFP', ports: R(1, 28, (i) => `${i}`) },
  { id: 'dlink-1210', cat: 'switch', type: 'switch', vendor: 'generic', role: 'switch', label: 'D-Link DGS-1210-28', sub: '24 GbE + 4 SFP', ports: R(1, 28, (i) => `${i}`) },
  { id: 'sw-generic8', cat: 'switch', type: 'switch', vendor: 'generic', role: 'switch', label: 'Switch administrable', sub: 'genérico · 8 puertos', ports: R(1, 8, (i) => `p${i}`) },
  { id: 'sw-generic24', cat: 'switch', type: 'switch', vendor: 'generic', role: 'switch', label: 'Switch administrable 24', sub: 'genérico · 24 puertos', ports: R(1, 24, (i) => `p${i}`) },
  { id: 'sw-u5', cat: 'switch', type: 'switch', vendor: 'generic', role: 'switch-u', label: 'Switch no administrable 5', sub: 'sin VLANs · 5 puertos', ports: R(1, 5, (i) => `p${i}`), unmanaged: true },
  { id: 'sw-u8', cat: 'switch', type: 'switch', vendor: 'generic', role: 'switch-u', label: 'Switch no administrable 8', sub: 'sin VLANs · 8 puertos', ports: R(1, 8, (i) => `p${i}`), unmanaged: true },
  { id: 'sw-u16', cat: 'switch', type: 'switch', vendor: 'generic', role: 'switch-u', label: 'Switch no administrable 16', sub: 'sin VLANs · 16 puertos', ports: R(1, 16, (i) => `p${i}`), unmanaged: true },
  { id: 'hub', cat: 'switch', type: 'switch', vendor: 'generic', role: 'switch-u', label: 'Hub', sub: 'repite todo por todos los puertos', ports: R(0, 5, (i) => `Port${i}`), unmanaged: true },
  { id: 'repeater', cat: 'switch', type: 'switch', vendor: 'generic', role: 'switch-u', label: 'Repetidor', sub: 'extiende el cable · 2 puertos', ports: ['Port0', 'Port1'], unmanaged: true },
  // ---------- Wi-Fi ----------
  { id: 'ap-generic', cat: 'ap', type: 'ap', vendor: 'generic', role: 'ap', label: 'Access point', sub: 'genérico · 2 SSID', ports: ['eth0', 'wlan1', 'wlan2'] },
  { id: 'ubnt-u6lite', cat: 'ap', type: 'ap', vendor: 'generic', role: 'ap', label: 'UniFi U6 Lite', sub: 'Wi-Fi 6 · 2 SSID', ports: ['eth0', 'wlan1', 'wlan2'] },
  { id: 'ubnt-u6pro', cat: 'ap', type: 'ap', vendor: 'generic', role: 'ap', label: 'UniFi U6 Pro', sub: 'Wi-Fi 6 · 3 SSID', ports: ['eth0', 'wlan1', 'wlan2', 'wlan3'] },
  { id: 'tp-eap245', cat: 'ap', type: 'ap', vendor: 'generic', role: 'ap', label: 'TP-Link EAP245', sub: 'Omada AC1750 · 2 SSID', ports: ['eth0', 'wlan1', 'wlan2'] },
  { id: 'tp-eap650', cat: 'ap', type: 'ap', vendor: 'generic', role: 'ap', label: 'TP-Link EAP650', sub: 'Omada Wi-Fi 6 · 3 SSID', ports: ['eth0', 'wlan1', 'wlan2', 'wlan3'] },
  { id: 'mt-capax', cat: 'ap', type: 'ap', vendor: 'generic', role: 'ap', label: 'MikroTik cAP ax', sub: 'Wi-Fi 6 · 2 SSID', ports: ['ether1', 'wlan1', 'wlan2'] },
  { id: 'cs-2802', cat: 'ap', type: 'ap', vendor: 'generic', role: 'ap', label: 'Cisco Aironet 2802i', sub: '2 SSID', ports: ['Gi0', 'wlan1', 'wlan2'] },
  { id: 'cs-3702i', cat: 'ap', type: 'ap', vendor: 'generic', role: 'ap', label: 'Cisco Aironet 3702i', sub: 'AP liviano (con WLC) · 2 SSID', ports: ['Gi0', 'wlan1', 'wlan2'] },
  // ---------- Terminales ----------
  { id: 'pc', cat: 'end', type: 'pc', vendor: 'generic', role: 'pc', label: 'PC de escritorio', sub: 'Windows', ports: ['eth0'] },
  { id: 'laptop', cat: 'end', type: 'pc', vendor: 'generic', role: 'laptop', label: 'Notebook', sub: 'cable o Wi-Fi', ports: ['eth0'] },
  { id: 'mobile', cat: 'end', type: 'pc', vendor: 'generic', role: 'mobile', label: 'Celular', sub: 'Wi-Fi', ports: ['eth0'] },
  { id: 'tablet', cat: 'end', type: 'pc', vendor: 'generic', role: 'tablet', label: 'Tablet', sub: 'Wi-Fi', ports: ['eth0'] },
  { id: 'printer', cat: 'end', type: 'pc', vendor: 'generic', role: 'printer', label: 'Impresora de red', sub: '9100 · IPP 631 · web', ports: ['eth0'], services: [80, 443, 631, 9100] },
  { id: 'ipphone', cat: 'end', type: 'pc', vendor: 'generic', role: 'phone', label: 'Teléfono IP', sub: 'SIP 5060', ports: ['eth0'], services: [5060, 80] },
  { id: 'camera', cat: 'end', type: 'pc', vendor: 'generic', role: 'camera', label: 'Cámara IP', sub: 'RTSP 554 · web', ports: ['eth0'], services: [80, 554], mode: 'static' },
  { id: 'tv', cat: 'end', type: 'pc', vendor: 'generic', role: 'tv', label: 'Smart TV / decodificador', sub: 'streaming', ports: ['eth0'] },
  { id: 'plc', cat: 'end', type: 'pc', vendor: 'generic', role: 'plc', label: 'PLC / equipo industrial', sub: 'Modbus TCP 502', ports: ['eth0'], services: [502], mode: 'static' },
  { id: 'labeq', cat: 'end', type: 'pc', vendor: 'generic', role: 'labeq', label: 'Equipo de laboratorio', sub: 'balanza, HPLC, estufa…', ports: ['eth0'], services: [502, 80], mode: 'static' },
  { id: 'clock', cat: 'end', type: 'pc', vendor: 'generic', role: 'clock', label: 'Reloj de fichaje', sub: 'biométrico · 4370', ports: ['eth0'], services: [4370, 80], mode: 'static' },
  { id: 'iot', cat: 'end', type: 'pc', vendor: 'generic', role: 'iot', label: 'Sensor IoT', sub: 'temperatura / humedad', ports: ['eth0'], services: [80, 1883] },
  { id: 'pos', cat: 'end', type: 'pc', vendor: 'generic', role: 'pos', label: 'Caja / POS', sub: 'punto de venta', ports: ['eth0'] },
  { id: 'sniffer', cat: 'end', type: 'pc', vendor: 'generic', role: 'pc', label: 'Sniffer', sub: 'equipo para capturar tráfico', ports: ['eth0'] },
  // ---------- Servidores ----------
  { id: 'server', cat: 'server', type: 'server', vendor: 'generic', role: 'server', label: 'Servidor', sub: 'Linux / Windows', ports: ['eth0'], services: [22, 80, 443] },
  { id: 'srv-dc', cat: 'server', type: 'server', vendor: 'generic', role: 'dc', label: 'Controlador de dominio', sub: 'AD · DNS · Kerberos', ports: ['eth0'], services: [53, 88, 135, 389, 445, 636, 3389] },
  { id: 'srv-files', cat: 'server', type: 'server', vendor: 'generic', role: 'files', label: 'Servidor de archivos', sub: 'SMB 445', ports: ['eth0'], services: [445, 3389] },
  { id: 'srv-web', cat: 'server', type: 'server', vendor: 'generic', role: 'web', label: 'Servidor web', sub: 'HTTP/HTTPS', ports: ['eth0'], services: [22, 80, 443] },
  { id: 'srv-mail', cat: 'server', type: 'server', vendor: 'generic', role: 'mail', label: 'Servidor de correo', sub: 'SMTP · IMAP · POP3', ports: ['eth0'], services: [25, 110, 143, 465, 587, 993, 995] },
  { id: 'srv-backup', cat: 'server', type: 'server', vendor: 'generic', role: 'backup', label: 'Servidor de backups', sub: 'Bacula 9101–9103', ports: ['eth0'], services: [22, 9101, 9102, 9103] },
  { id: 'srv-db', cat: 'server', type: 'server', vendor: 'generic', role: 'server', label: 'Servidor de base de datos', sub: 'SQL Server · PostgreSQL', ports: ['eth0'], services: [1433, 5432, 3389] },
  { id: 'nas', cat: 'server', type: 'server', vendor: 'generic', role: 'nas', label: 'NAS', sub: 'Synology / QNAP', ports: ['eth0'], services: [80, 443, 445, 5000, 5001] },
  { id: 'nvr', cat: 'server', type: 'server', vendor: 'generic', role: 'nvr', label: 'NVR / grabador', sub: 'cámaras IP', ports: ['eth0'], services: [80, 554, 8000] },
  { id: 'pbx', cat: 'server', type: 'server', vendor: 'generic', role: 'pbx', label: 'Central telefónica IP', sub: 'Asterisk / Issabel', ports: ['eth0'], services: [5060, 80, 443] },
  { id: 'hypervisor', cat: 'server', type: 'server', vendor: 'generic', role: 'server', label: 'Hipervisor', sub: 'Proxmox / ESXi', ports: ['eth0'], services: [22, 443, 8006] },
  { id: 'cs-wlc', cat: 'server', type: 'server', vendor: 'generic', role: 'server', label: 'Controladora Wi-Fi (WLC)', sub: 'Cisco 3504 · CAPWAP', ports: ['eth0'], services: [443, 5246, 5247] },
  // ---------- WAN ----------
  { id: 'isp-dhcp', cat: 'wan', type: 'isp', vendor: 'generic', role: 'isp', label: 'ISP por DHCP', sub: 'cablemódem en bridge', ports: ['eth0'], isp: { mode: 'dhcp', name: 'ISP (DHCP)' } },
  { id: 'isp-pppoe', cat: 'wan', type: 'isp', vendor: 'generic', role: 'ont', label: 'Fibra con PPPoE', sub: 'ONT/módem en bridge', ports: ['eth0'], isp: { mode: 'pppoe', name: 'Fibra (PPPoE)', network: '203.0.113.0/24', gateway: '203.0.113.1', clientIp: '203.0.113.33' } },
  { id: 'isp-dsl', cat: 'wan', type: 'isp', vendor: 'generic', role: 'modem', label: 'Módem DSL', sub: 'ADSL/VDSL con PPPoE', ports: ['eth0'], isp: { mode: 'pppoe', name: 'DSL (PPPoE)', network: '192.0.2.0/24', gateway: '192.0.2.1', clientIp: '192.0.2.77' } },
  { id: 'isp-cable', cat: 'wan', type: 'isp', vendor: 'generic', role: 'modem', label: 'Cablemódem', sub: 'DOCSIS por DHCP', ports: ['eth0'], isp: { mode: 'dhcp', name: 'Cable (DHCP)' } },
  { id: 'isp-static', cat: 'wan', type: 'isp', vendor: 'generic', role: 'isp', label: 'Enlace con IP fija', sub: 'dedicado / corporativo', ports: ['eth0'], isp: { mode: 'static', name: 'Enlace dedicado', network: '198.51.100.8/29', gateway: '198.51.100.9', clientIp: '198.51.100.10' } },
  { id: 'isp-lte', cat: 'wan', type: 'isp', vendor: 'generic', role: 'lte', label: 'Módem 4G/LTE', sub: 'respaldo celular (CGNAT)', ports: ['eth0'], isp: { mode: 'dhcp', name: '4G/LTE', network: '100.72.14.0/24', gateway: '100.72.14.1', clientIp: '100.72.14.57' } },
  { id: 'isp-starlink', cat: 'wan', type: 'isp', vendor: 'generic', role: 'starlink', label: 'Starlink', sub: 'satelital (CGNAT)', ports: ['eth0'], isp: { mode: 'dhcp', name: 'Starlink', network: '100.64.0.0/10', gateway: '100.64.0.1', clientIp: '100.79.21.8' } },
];

export const byId = new Map(CATALOG.map((m) => [m.id, m]));
export const DEFAULT_MODEL = {
  router: { mikrotik: 'mt-rb4011', cisco: 'cs-generic', generic: 'home-router' },
  switch: { cisco: 'cs-2950', tplink: 'tp-sg3428', generic: 'sw-generic8' },
  ap: { generic: 'ap-generic' }, pc: { generic: 'pc' }, server: { generic: 'server' }, isp: { generic: 'isp-dhcp' },
};
export function modelFor(type, vendor, modelId) {
  if (modelId && byId.has(modelId)) return byId.get(modelId);
  const d = DEFAULT_MODEL[type] || {};
  return byId.get(d[vendor] || Object.values(d)[0]);
}
export function modelLabel(dev) { const m = byId.get(dev.model) || modelFor(dev.type, dev.vendor); return m ? `${m.label}${m.sub ? ' · ' + m.sub : ''}` : dev.type; }
// Switch multicapa (acepta ip routing, SVIs ruteadas, puertos ruteados, OSPF/RIP)
export function isL3Switch(dev) { return dev?.type === 'switch' && !!byId.get(dev.model)?.l3; }
export function roleOf(dev) { return dev.role || byId.get(dev.model)?.role || { router: 'router', switch: 'switch', ap: 'ap', pc: 'pc', server: 'server', isp: 'isp' }[dev.type]; }
export function searchCatalog(q) { q = String(q || '').toLowerCase(); return CATALOG.filter((m) => !q || `${m.id} ${m.label} ${m.sub} ${m.cat}`.toLowerCase().includes(q)); }
