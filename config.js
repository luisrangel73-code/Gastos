// Configuración de la app de gastos.
// 1) Pega aquí el "ID de cliente" OAuth de Google (tipo "Aplicación web").
//    Si lo dejas vacío, la app te lo pedirá en Ajustes (se guarda solo en ese dispositivo).
// 2) ROOT_FOLDER es el nombre de la carpeta principal en Google Drive.
export const CONFIG = {
  CLIENT_ID: '',
  ROOT_FOLDER: 'Gastos',
  CURRENCY: 'EUR',
  DEFAULT_PEOPLE: ['Persona 1', 'Persona 2'],
  // Tamaño máximo (lado mayor, px) al que se reducen las fotos para ahorrar espacio.
  MAX_IMAGE_SIDE: 2000,
};
