# Configurar Google Drive para ChefE

> **Ya está hecho.** El proyecto `ChefE` existe en Google Cloud y la app trae su ID de cliente preconfigurado,
> así que en cada dispositivo basta con ir a **Ajustes → Conectar Google Drive** con una cuenta autorizada como
> usuario de prueba (se agregan más en *Google Auth Platform → Público*). Lo que sigue documenta cómo se configuró.

ChefE lee tus recetas desde una carpeta de tu Google Drive. Para que la app pueda pedirte permiso, Google exige un
**ID de cliente OAuth**. Se crea una sola vez, es gratis y tarda unos 10 minutos.

> ChefE pide permiso de **lectura** (`drive.readonly`) y `drive.file`, que solo le deja crear y editar los archivos que la propia app sube (las recetas que importas). No puede modificar ni borrar nada más. El token queda guardado únicamente en tu dispositivo,
> y la app no envía tus datos a ningún otro servidor: habla directamente con Google.

## 1. Crear el proyecto en Google Cloud

1. Entra a <https://console.cloud.google.com/> con tu cuenta de Google.
2. Arriba, en el selector de proyectos, elige **Proyecto nuevo**, ponle `ChefE` y créalo.
3. Con el proyecto `ChefE` seleccionado, ve a **APIs y servicios → Biblioteca**, busca **Google Drive API** y pulsa **Habilitar**.

## 2. Pantalla de consentimiento

1. Ve a **Google Auth Platform** (menú ☰ → *APIs y servicios* → *Pantalla de consentimiento de OAuth*) y pulsa **Comenzar**.
2. Nombre de la app: `ChefE`. Correo de asistencia: el tuyo.
3. Público: **Externo**. Correo de contacto: el tuyo. Acepta y crea.
4. En **Público → Usuarios de prueba**, agrega tu propia cuenta de Gmail (y la de quien quieras que use la app).
5. En **Acceso a los datos → Agregar o quitar permisos**, agrega `https://www.googleapis.com/auth/drive.readonly` y `https://www.googleapis.com/auth/drive.file`, y guarda.

La app puede quedarse en modo *Prueba*: para uso personal no hace falta publicarla ni verificarla.

## 3. Crear el ID de cliente

1. En **Google Auth Platform → Clientes**, pulsa **Crear cliente**.
2. Tipo de aplicación: **Aplicación web**. Nombre: `ChefE web`.
3. En **Orígenes autorizados de JavaScript** agrega:
   - `https://jmeterovic-bit.github.io`
   - (opcional, para pruebas locales) `http://localhost:8000`
4. Deja vacío *URIs de redireccionamiento*. Pulsa **Crear**.
5. Copia el **ID de cliente** (termina en `.apps.googleusercontent.com`).

## 4. Conectar ChefE

1. Abre ChefE: <https://jmeterovic-bit.github.io/ChefE/>
2. Ve a **Ajustes** (rueda dentada), pega el ID de cliente y pulsa **Conectar Google Drive**.
3. Google mostrará *«Google no verificó esta app»*: pulsa **Continuar** (es tu propia app) y acepta el permiso de lectura.
4. ChefE buscará la carpeta `ChefE` y descargará las recetas y sus imágenes para tenerlas también sin conexión.

Repite el paso 4 en cada dispositivo (celular, PC, Boox). El ID de cliente es el mismo en todos.

## Uso diario

- El permiso de Google dura una hora. Al abrir la app, las recetas ya descargadas se ven al instante; para traer
  recetas nuevas pulsa el botón de **sincronizar** (las flechas en círculo). Si se pone rojo, solo hay que tocarlo.
- Las recetas e imágenes quedan guardadas en el dispositivo, así que en la cocina no necesitas internet.

## Estructura de la carpeta en Drive

```
ChefE/
├── recetas/
│   ├── tarte-tatin.json
│   └── ...
└── imagenes/
    ├── tarte-tatin/
    │   ├── portada.jpg
    │   └── paso-3.jpg
    └── ...
```

En el JSON, las imágenes se escriben relativas a `imagenes/`, por ejemplo `"image": "tarte-tatin/paso-3.jpg"`.
El formato completo está en [FORMATO-RECETAS.md](FORMATO-RECETAS.md).
