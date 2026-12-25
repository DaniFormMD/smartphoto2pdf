# SmartPhoto2PDF

**SmartPhoto2PDF** è una **Progressive Web App (PWA) mobile-first 100% client-side (On-Device)** per convertire foto dalla galleria o scatti diretti da fotocamera in documenti PDF intelligenti, leggeri e personalizzati — direttamente su smartphone **iOS** e **Android**, anche **offline** e con **privacy totale** (nessuna immagine viene mai inviata a server remoti).

---

## Funzionalità Principali

1. **Acquisizione Mobile, Galleria & Protezione RAM**
   - Doppio ingresso rapido dalla barra inferiore: **Scatta** (fotocamera posteriore `capture="environment"`) e **Galleria** (selezione multipla `JPG`, `JPEG`, `PNG`, `WEBP`, `HEIC/HEIF`).
   - Decodifica on-device **HEIC/HEIF** (`heic2any`, caricato on-demand) e lettura metadati **EXIF** (`exifr`) per orientamento automatico e data di scatto.
   - **Protezione RAM Mobile:** ridimensionamento preventivo controllato (`maxLongEdge` configurabile fino a `2400 px`, limite area sicuro iOS Safari), rilascio deterministico di `ObjectURL` (`URL.revokeObjectURL`) e azzeramento sincrono dei canvas temporanei (`canvas.width = 0; canvas.height = 0`), con elaborazione pesante delegata a un **Web Worker** dedicato (`src/workers/imageProcessor.worker.ts`).
   - Riordino touch-friendly con drag-and-drop (`@dnd-kit/core` + `@dnd-kit/sortable`), rotazione 90° ed eliminazione immediata.

2. **Motore Intelligente On-Device (Auto-Crop, Filtri & OCR)**
   - **Auto-Crop & Rettifica Prospettica:** rilevamento automatico dei 4 angoli del documento in TypeScript puro (nessun bundle OpenCV da 10 MB) + editor touch a schermo intero con 4 maniglie trascinabili (`44×44 px`), **lente d'ingrandimento (loupe)** sopra il dito e toggle per attivare/disattivare il ritaglio per singola foto.
   - **4 Profili Visivi:** *Originale*, *Documento Nitido* (rimozione ombre/sfondo grigio tramite stima del campo di illuminazione locale), *Bianco e Nero Stampa* (alto contrasto) e *Foto Bilanciata*.
   - **Orientamento Adattivo:** scelta automatica Verticale/Orizzontale per singola pagina oppure blocco globale.
   - **OCR Locale On-Demand (`tesseract.js`):** disattivato di default per mantenere l'avvio leggerissimo; scarica e mette in cache i modelli linguistici (`ita`, `eng`, `ita+eng`) solo quando l'utente attiva il toggle OCR, incorporando un livello di testo invisibile ricercabile nel PDF.

3. **Motore PDF (`pdf-lib`), Budget di Peso & Password**
   - Formati **A4**, **Letter**, **A5** o **Adatta alla foto**; griglie da **1, 2 o 4 foto/pagina**; margini regolabili **0–30 mm** e colore di sfondo pagina personalizzabile.
   - Intestazione e piè di pagina con segnaposto dinamici `{pagina}`, `{totale}`, `{data}`, didascalie data EXIF, filigrana testuale (testo, opacità, rotazione) e metadati PDF (Titolo, Autore).
   - **Budget Peso Intelligente:** slider qualità/risoluzione + limiti automatici **2 MB / 5 MB / 10 MB** con ciclo iterativo adattivo di compressione JPEG e ridimensionamento finché il PDF rientra nel budget.
   - **Protezione Password PDF Client-Side:** implementata tramite `@pdfsmaller/pdf-encrypt-lite` (~9 KB pure JS, caricata on-demand solo se abilitata), che applica cifratura PDF standard RC4 128-bit (`/Encrypt`) interamente nel browser senza usare API inesistenti di `pdf-lib`.

4. **UX Mobile-First, Preset 1-Tap & Condivisione Nativa**
   - Controlli a una mano nella barra inferiore con `env(safe-area-inset-bottom)`, target touch minimi `44×44 px`, bottom-sheet scorrevoli, tema chiaro/scuro automatico.
   - **3 Preset 1-Tap:** *Scansione Documento*, *Album Foto* e *Allegato Leggero*.
   - **Esportazione Nativa Mobile:** usa la `Web Share API` (`navigator.share` con `File`) per condividere direttamente il PDF su WhatsApp, Telegram, Mail o App File, con fallback automatico al download classico.

---

## Struttura del Progetto

```text
smartphoto2pdf/
├── public/
│   ├── _redirects               # Fallback SPA per Cloudflare Pages
│   ├── favicon.svg
│   └── icons/                   # Icone PNG PWA generate (192, 512, maskable, apple-touch)
├── scripts/
│   └── generate-icons.mjs       # Generatore automatico icone PNG
├── src/
│   ├── components/              # UI mobile-first (Header, Preset, PhotoGrid, CropEditorModal, SettingsSheet, PreviewSheet, BottomActionBar)
│   ├── lib/
│   │   ├── documentDetector.ts  # Rilevamento 4 angoli, omografia prospettica e 4 filtri visivi
│   │   ├── imagePipeline.ts     # HEIC (heic2any), EXIF (exifr), orchestratore Web Worker + fallback
│   │   ├── memoryGuard.ts       # Protezione RAM mobile, ObjectURL tracker, releaseCanvas
│   │   ├── ocrEngine.ts         # OCR on-demand lazy-loaded (tesseract.js) + cache stato
│   │   ├── pdfEncryption.ts     # Cifratura PDF client-side verificata (@pdfsmaller/pdf-encrypt-lite)
│   │   ├── pdfEngine.ts         # Generazione PDF (pdf-lib), layout, watermark, OCR layer, budget MB
│   │   ├── presets.ts           # I 3 Preset 1-Tap e configurazione di default
│   │   └── shareExport.ts       # Web Share API con File + fallback download
│   ├── types/index.ts
│   ├── workers/
│   │   └── imageProcessor.worker.ts
│   ├── App.tsx
│   ├── index.css
│   └── main.tsx                 # Registrazione Service Worker PWA
├── tests/
│   ├── helpers/syntheticImages.ts
│   ├── unit/                    # Suite Vitest (pipeline immagini + PDF engine)
│   └── e2e/                     # Suite Playwright mobile (Pixel 7 & iPhone 14)
├── vercel.json                  # Configurazione deploy statico Vercel
└── vite.config.ts               # Vite + Tailwind + vite-plugin-pwa + @vitejs/plugin-basic-ssl
```

---

## Sviluppo Locale e Prova da Smartphone via Wi-Fi (HTTPS)

La fotocamera mobile (`getUserMedia` / `capture`) e i Service Worker PWA richiedono un contesto sicuro **HTTPS**. Il dev server include già `@vitejs/plugin-basic-ssl` e `host: true`.

```bash
npm install
npm run dev
```

1. Avvia `npm run dev` sul tuo computer collegato allo stesso Wi-Fi dello smartphone.
2. Leggi l'indirizzo **Network** stampato da Vite (es. `https://192.168.1.X:5173`).
3. Aprilo da Safari (iPhone) o Chrome (Android) e accetta il certificato self-signed di sviluppo locale (*Avanzate → Procedi*).

---

## Test e Validazione Automatica

```bash
npm run typecheck   # Verifica TypeScript strict (zero errori)
npm run build       # Genera icone, typecheck e build PWA di produzione in dist/
npm test            # Suite Vitest (pipeline immagini, auto-crop, pdf-lib, budget MB, cifratura)
npm run test:e2e    # Suite Playwright mobile (Pixel 7 e iPhone 14 su build di produzione)
```

---

## Pubblicazione Gratuita Online

### Opzione A: GitHub Pages (Automatico via GitHub Actions)
Il workflow [`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml) compila e pubblica automaticamente la PWA su GitHub Pages ad ogni push su `main`:
- URL live: `https://daniformmd.github.io/smartphoto2pdf/`
- Configurato automaticamente con `VITE_BASE_PATH=/smartphoto2pdf/`, `manifest.webmanifest` scoped e Service Worker offline.

### Opzione B: Vercel
1. Carica la cartella `smartphoto2pdf` su un repository GitHub (anche privato).
2. Accedi a [vercel.com](https://vercel.com), clicca **Add New Project**, importa il repo (Framework: **Vite**, Build Command: `npm run build`, Output Directory: `dist` — già configurato in `vercel.json`).
3. Clicca **Deploy**: otterrai subito un URL HTTPS gratuito permanente (`https://<nome-progetto>.vercel.app`).

### Opzione C: Cloudflare Pages
1. Carica il progetto su GitHub (oppure carica direttamente la cartella `dist/` dopo `npm run build` tramite **Direct Upload**).
2. Su [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages** → **Create** → **Pages**, imposta Build Command `npm run build` e Output Directory `dist` (`public/_redirects` è già pronto).
3. Pubblica e ottieni un URL HTTPS gratuito su `*.pages.dev`.

---

## Installazione sulla Schermata Home (Uso Offline come App Nativa)

### Su iPhone (iOS Safari)
1. Apri l'URL HTTPS della tua PWA in **Safari** (non in Chrome/in-app browser).
2. Tocca l'icona **Condividi** (quadrato con freccia verso l'alto) nella barra inferiore.
3. Scorri e seleziona **Aggiungi alla schermata Home** → **Aggiungi**. Da quel momento si aprirà a schermo intero senza barra browser e funzionerà anche in modalità aereo.

### Su Android (Google Chrome)
1. Apri l'URL HTTPS della tua PWA in **Chrome**.
2. Tocca il pulsante **Installa** nell'intestazione dell'app (oppure il menu `⋮` → **Installa app** / **Aggiungi a schermata Home**).
3. Conferma **Installa**: l'app apparirà tra le tue app Android con supporto offline completo.
