import { linkLessons, netLessons } from './lessons-link-net.js';
import { transportLessons, nameLessons } from './lessons-transport-names.js';
import { appLessons, tunnelLessons } from './lessons-app.js';

export const CATEGORIES = [
  { id: 'app', name: 'Web y aplicaciones' },
  { id: 'transporte', name: 'Transporte' },
  { id: 'red', name: 'Red y ruteo' },
  { id: 'nombres', name: 'Nombres y seguridad' },
  { id: 'enlace', name: 'Enlace y acceso' },
  { id: 'tuneles', name: 'Túneles y proxies' },
];
export const LESSONS = [...appLessons, ...transportLessons, ...netLessons, ...nameLessons, ...linkLessons, ...tunnelLessons];
