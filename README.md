# PDF MST

**PDF MST** è uno **studio PDF completo mobile-first 100% client-side e offline (PWA)** dal design editoriale opaco (zero HDR, zero server remoti, privacy totale) progettato per fare tutto in un'unica app sullo smartphone senza dipendere da servizi esterni.

**Live su GitHub Pages:** https://daniformmd.github.io/smartphoto2pdf/

---

## Funzionalità Principali (Tutto in Un'Unica App)

1. **Scrivi come vuoi il PDF (Comandi in Linguaggio Naturale On-Device)**
   - Barra comandi in italiano/inglese: scrivi direttamente cosa vuoi (es. *"A4 orizzontale senza bordi, 2 foto per pagina, bianco e nero, max 2 MB, titolo Fatture, filigrana BOZZA, copertina Bilancio, ordina per pagina"*) e PDF MST configura, riordina ed esporta automaticamente in 1 tap (con pulsante **Annulla**).

2. **Convertitore Universale (15+ Formati 100% On-Device)**
   - **Immagini:** `JPG`, `JPEG`, `PNG`, `WEBP`, `HEIC/HEIF`, `AVIF`, `BMP`, `GIF`, `ICO`, `SVG`.
   - **Documenti & Tabelle:** **Word `.docx`**, **Excel `.xlsx`**, **CSV / TSV** (incluso `;` italiano), **Markdown `.md`**, **HTML**, **TXT / JSON / XML / LOG** — impaginati automaticamente su fogli editoriali ad alta risoluzione mescolabili con le foto.
   - **PDF esistenti (`.pdf`):** caricabili direttamente per **Unisci**, **Modifica**, **Taglia**, **Firma** o **Proteggi con password**.

3. **Adattamento Immagini Anti-Bordi & Alta Portata fino a 1 GB**
   - Modalità **Anti-Bordi** (predefinita), **Riempi 100% (0 mm con clipping vettoriale `pdf-lib`)** o **Intera** per eliminare le fasce bianche inutili su smartphone preservando screenshot lunghi.
   - Auto-crop a 4 angoli rifinito verso l'interno per eliminare i bordi scuri del tavolo, editor touch con **lente d'ingrandimento (loupe)** e 4 profili stampa.
   - Importazione a blocchi salva-RAM + streaming pagina-per-pagina in `pdf-lib` (risoluzioni fino a **4096 px**, budget peso fino a **1 GB**).

4. **Riordino Intelligente & Taglia PDF (Capitoli / Contesto & Manuale)**
   - **Ordina Auto** (EXIF, sequenze numeriche naturali, impronta visiva) e **Leggi Pag. (OCR)** per numeri pagina e titoli capitolo.
   - **Taglia PDF** sia sulle foto caricate sia su PDF esistenti (capitoli/segnalibri `/Outlines`, forbici visive, intervalli liberi, ogni N pagine) con pacchetto **`.zip`** client-side.

5. **Strumenti Studio Integrati (Unisci · Modifica · Firma · Copertina · Note · Estrai)**
   - **Unisci PDF** lossless (`pdf-lib`), **Modifica PDF esistenti** (elimina/ruota pagine, numerazione, filigrana, firma, password RC4-128).
   - **Firma Autografa Touch** (inchiostro nero, blu notarile o timbro rosso, salvata in locale).
   - **Copertina Editoriale** & **Crea Pagina Nota/Testo** direttamente in app.
   - **Estrai Testo (OCR Copiabile)** & **Converti Foto in JPG / PNG / WEBP** (anche in `.zip`).

---

## Comandi Sviluppo e Test

```bash
npm install
npm run dev         # Server HTTPS locale per LAN Wi-Fi
npm run lint        # Analisi statica oxlint
npm run typecheck   # Verifica TypeScript strict
npm run build       # Genera icone PNG + build PWA di produzione
npm test            # Suite Vitest (image pipeline, PDF engine, smart order, splitter, universal converter, toolkit)
npm run test:e2e    # Suite Playwright mobile (Pixel 7 e iPhone 14)
```
