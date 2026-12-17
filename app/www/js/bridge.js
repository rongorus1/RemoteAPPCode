// Puente a los plugins nativos locales (android/.../plugins/*.kt).
// En navegador de escritorio (sin nativo) isNative=false y la app usa modo demo.
// El runtime de Capacitor (www/vendor/capacitor.js) se carga antes como script clásico.
const { Capacitor, registerPlugin } = window.capacitorExports;

export const isNative = Capacitor.isNativePlatform();

// HTTP + SSE nativos (OkHttp). Sin CORS, con Basic auth.
export const OpenCodeBridge = registerPlugin("OpenCodeBridge");
// Almacenamiento cifrado con clave AES-256 en AndroidKeyStore.
export const SecureStore = registerPlugin("SecureStore");
// BiometricPrompt + PIN propio + FLAG_SECURE.
export const AppLock = registerPlugin("AppLock");
// Comprobación de actualizaciones en GitHub Releases (solo nativo).
export const Update = registerPlugin("Update");
// Permiso de notificaciones del dispositivo + avisos locales Android.
export const DeviceNotifications = registerPlugin("DeviceNotifications");
