# PDF MST

**PDF MST** è una **Progressive Web App (PWA) mobile-first 100% client-side (On-Device)** con estetica editoriale opaca (zero HDR, zero server remoti, privacy totale) progettata per convertire lotti estesi di foto in PDF fino a **1 GB**, riordinare automaticamente le pagine leggendo testo e contesto, e tagliare qualsiasi PDF per capitoli o manualmente direttamente dallo smartphone.

**Live su GitHub Pages:** https://daniformmd.github.io/smartphoto2pdf/

---

## Funzionalità Principali

1. **Acquisizione Mobile, Lotti Estesi & Portata fino a 1 GB**
   - Doppio ingresso rapido dalla barra inferiore: **Scatta** (`capture="environment"`) e **Galleria** (selezione multipla `JPG`, `JPEG`, `PNG`, `WEBP`, `HEIC/HEIF`).
   - **Importazione a lotti salva-RAM:** genera solo miniature leggere al caricamento (le anteprime HD dell'editor vengono create on-demand e revocate alla chiusura), consentendo di gestire grandi volumi di immagini senza bloccare Safari iOS o Android Chrome.
   - **Streaming pagina-per-pagina in `pdf-lib`:** elabora e incorpora ogni pagina rilasciando subito i buffer temporanei, con risoluzioni fino a **4096 px** e budget di peso configurabili (**2 / 5 / 10 / 50 / 250 MB / 1 GB / Libero**).

2. **Riordino Intelligente Automatico (100% On-Device)**
   - **Ordina Auto (Rapido):** analizza metadati EXIF (timestamp di scatto), sequenze numeriche naturali dei nomi file (`pag_2` prima di `pag_10`) e impronte visive (continuità scena/documento).
   - **Leggi Pag. (OCR):** legge i numeri di pagina (`Pagina 3`, `3 / 12`, `- 4 -`) e i titoli di capitolo (`Capitolo 1`, `Sezione II`, `Appendice`) direttamente dalle immagini tramite `tesseract.js` locale, riordinando automaticamente e raggruppando i capitoli con pulsante **Ripristina** (Undo).

3. **Taglia PDF (Per Capitoli / Contesto & Manuale)**
   - Funziona sia **sulle foto caricate** sia su **qualsiasi file `.pdf` esistente** caricato dal dispositivo (taglio lossless con `pdf-lib` `copyPages`).
   - **Modalità Automatica (Capitoli / Contesto):** rileva i capitoli tramite titoli OCR, ripartenze di numerazione, stacchi temporali EXIF, cambi di contesto visivo Documento/Foto oppure segnalibri nativi `/Outlines` e cambi di orientamento nei PDF esistenti.
   - **Modalità Manuale:** forbici visive 1-tap tra le pagine, sintassi a intervalli (`Intro: 1-3, Corpo: 4-8`) oppure divisione ogni N pagine.
   - Esportazione dei singoli capitoli PDF + pacchetto **Scarica tutti (.zip)** generato interamente lato client (`src/lib/miniZip.ts`).

4. **Motore Scansione, Filtri Stampa, OCR & Sicurezza**
   - Auto-crop a 4 angoli con omografia prospettica pure-TS, editor touch con **lente d'ingrandimento (loupe)** e 4 profili visivi (*Originale*, *Documento Nitido*, *B&N Stampa*, *Foto Bilanciata*).
   - Formati **A4 / Letter / A5 / Adatta**, griglie **1 / 2 / 4 foto per pagina**, intestazione/piè di pagina con `{pagina}`, `{totale}`, `{data}`, filigrana, metadati PDF, OCR locale on-demand (`ita`/`eng`) e cifratura password client-side RC4-128 (`@pdfsmaller/pdf-encrypt-lite`).

---

## Comandi Sviluppo e Test

```bash
npm install
npm run dev         # Server HTTPS locale per LAN Wi-Fi
npm run typecheck   # Verifica TypeScript strict
npm run lint        # Analisi statica oxlint
npm run build       # Genera icone PNG + build PWA di produzione
npm test            # Suite Vitest (image pipeline, PDF engine, smart order, splitter, ZIP)
npm run test:e2e    # Suite Playwright mobile (Pixel 7 e iPhone 14)
```

---

## Installazione sulla Schermata Home

- **iPhone (Safari):** apri https://daniformmd.github.io/smartphoto2pdf/ in **Safari** → **Condividi** → **Aggiungi alla schermata Home**.
- **Android (Chrome):** apri https://daniformmd.github.io/smartphoto2pdf/ in **Chrome** → **Installa** (o menu `⋮` → **Installa app**).
