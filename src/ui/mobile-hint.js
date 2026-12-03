// En pantallas chicas, la primera vez que se entra al explorador o al laboratorio, se recomienda usar una PC o laptop.
import { h, modal, copyText, toast, store } from './dom.js';

export const isSmall = () => matchMedia('(max-width: 760px)').matches;
const KEY = 'redlab.mobileOk';

export function mobileHint() {
  if (!isSmall() || store.get(KEY)) return;
  const body = h('div', { class: 'mob-hint' },
    h('div', { class: 'mob-hint-ic', 'aria-hidden': 'true' }, '🖥️'),
    h('p', null, 'RuteáLab está pensado para una pantalla grande: las animaciones, la consola y el laboratorio necesitan espacio, teclado y mouse.'),
    h('p', { class: 'muted' }, 'En el celular funciona, pero es incómodo. Si podés, abrilo en una PC o laptop.'),
    h('button', { class: 'btn', onclick: () => { copyText(location.href.split('#')[0]); toast('Link copiado: pasátelo a la PC'); } }, '⧉ Copiar el link para la PC'));
  modal('Mejor en PC o laptop', body, [{ label: 'Seguir en el celular', primary: true, onclick: () => { store.set(KEY, 1); } }]);
}
