# Guía de Compilación Android (APK vía Capacitor) — Metrópolis

Esta guía describe cómo empaquetar `@metropolis/web` como aplicación nativa Android utilizando **Capacitor**, verificando el presupuesto de tamaño (`< 35 MB`), integración de haptics/splash/status bar, optimización de WebView y firma de release.

> **Referencia de configuración:** [`apps/web/capacitor.config.ts`](../apps/web/capacitor.config.ts)  
> **App ID:** `com.metropolis.boardgame` · **App Name:** `Metrópolis` · **Web dir:** `dist` · **Scheme:** `https`

---

## 1. Prerrequisitos

| Herramienta | Versión recomendada | Verificación |
| --- | --- | --- |
| Node.js | `>= 22.0.0` | `node -v` |
| npm | `>= 10.0.0` | `npm -v` |
| JDK | `17` o `21` | `java -version` |
| Android SDK | API 34+ (`cmdline-tools`, `platform-tools`, `build-tools`) | `sdkmanager --list_installed` |
| Android Studio | Opcional (recomendado para emulador y profiling) | — |

Asegúrate de tener definidas las variables de entorno:

```bash
export ANDROID_HOME="$HOME/Android/Sdk"
export PATH="$PATH:$ANDROID_HOME/platform-tools:$ANDROID_HOME/cmdline-tools/latest/bin"
```

---

## 2. Preparación de dependencias Capacitor

Desde la raíz del monorepo, instala los paquetes de Capacitor en `@metropolis/web` si aún no están presentes:

```bash
npm install --workspace=@metropolis/web @capacitor/core @capacitor/android @capacitor/haptics @capacitor/splash-screen @capacitor/status-bar
npm install -D --workspace=@metropolis/web @capacitor/cli
```

Genera el proyecto nativo Android por primera vez:

```bash
npm run build:web
npx --workspace=@metropolis/web cap add android
```

---

## 3. Sincronización del build web

Cada vez que cambies el código de `apps/web`:

```bash
npm run cap:sync
```

Este comando ejecuta `npm run build:web` y copia `apps/web/dist` al proyecto `apps/web/android/app/src/main/assets/public`, además de sincronizar los plugins nativos.

---

## 4. Compilación de APK Debug y verificación de presupuesto (`< 35 MB`)

```bash
cd apps/web/android
./gradlew assembleDebug
```

El APK generado se ubicará en:

```text
apps/web/android/app/build/outputs/apk/debug/app-debug.apk
```

Verifica que cumple el presupuesto definido en [`docs/SPEC.md`](SPEC.md) (`< 35 MB`):

```bash
ls -lh app/build/outputs/apk/debug/app-debug.apk
# En bytes exactos (35 MB = 36700160 bytes)
stat -c%s app/build/outputs/apk/debug/app-debug.apk
```

Para instalar en un dispositivo físico o emulador conectado por ADB:

```bash
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

---

## 5. Haptics, SplashScreen, StatusBar y optimización WebView

La configuración base ya reside en [`apps/web/capacitor.config.ts`](../apps/web/capacitor.config.ts):

- **HTTPS Scheme:** `server.androidScheme: 'https'` y `cleartext: false` aseguran compatibilidad con cookies seguras, Service Workers y APIs modernas dentro del WebView.
- **SplashScreen:** Fondo `#0b1220`, pantalla completa inmersiva y autocierre en `1500 ms` sin spinner.
- **StatusBar:** Estilo `DARK` con fondo `#0b1220` y `overlaysWebView: false` para evitar solapamiento con el HUD superior.
- **Haptics:** El plugin `@capacitor/haptics` permite retroalimentación táctil en tirada de dados, compra de propiedades, alertas de subasta y cambios de turno. En web/PWA se degrada silenciosamente si no existe bridge nativo.
- **Optimización WebView:**
  - `webContentsDebuggingEnabled: false` en release (actívalo solo temporalmente durante depuración local).
  - `android.allowMixedContent: false`.
  - Mantén `apps/web/dist` ligero (Canvas 2D sin assets pesados ni fuentes duplicadas) para sostener memoria `< 250 MB` y APK `< 35 MB`.
  - En `apps/web/android/app/src/main/AndroidManifest.xml`, confirma que `android:hardwareAccelerated="true"` está habilitado en `<application>` y que existe `<uses-permission android:name="android.permission.INTERNET" />`.

---

## 6. Firma y compilación de Release (APK / AAB)

> **Importante:** Nunca subas el archivo `.jks`/`.keystore` ni las contraseñas al repositorio Git.

### 6.1 Generar keystore de producción

```bash
keytool -genkeypair -v \
  -keystore metropolis-release.jks \
  -keyalg RSA -keysize 2048 -validity 10000 \
  -alias metropolis
```

### 6.2 Configurar `signingConfigs` en Gradle

Crea un archivo local no versionado `apps/web/android/keystore.properties`:

```properties
storeFile=/ruta/segura/metropolis-release.jks
storePassword=CAMBIAR_PASSWORD
keyAlias=metropolis
keyPassword=CAMBIAR_PASSWORD
```

Referéncialo en `apps/web/android/app/build.gradle` dentro de `signingConfigs.release` y asígnalo a `buildTypes.release` (con `minifyEnabled true` y `shrinkResources true` recomendados para minimizar tamaño del APK).

### 6.3 Compilar y verificar firma

```bash
cd apps/web/android
./gradlew assembleRelease bundleRelease
```

Artefactos resultantes:
- **APK:** `app/build/outputs/apk/release/app-release.apk`
- **AAB (Google Play):** `app/build/outputs/bundle/release/app-release.aab`

Verifica la firma y el tamaño final:

```bash
apksigner verify --verbose app/build/outputs/apk/release/app-release.apk
ls -lh app/build/outputs/apk/release/app-release.apk
```

---

## 7. Solución de problemas frecuentes

- **Error `SDK location not found`:** Define `ANDROID_HOME` o crea `apps/web/android/local.properties` con `sdk.dir=/ruta/a/Android/Sdk`.
- **Cambios web no se reflejan en el APK:** Ejecuta `npm run cap:sync` antes de volver a compilar con Gradle.
- **Conexión WebSocket rechazada en local:** En producción usa siempre `wss://` sobre `https://`. Para pruebas locales con emulador Android, apunta a `http://10.0.2.2:3001` y habilita temporalmente tráfico cleartext solo en build debug mediante `network_security_config.xml`.
