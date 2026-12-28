# Prospection Tracker 2027

Mini-CRM personnel (PWA) pour piloter en parallèle deux démarches distinctes sur la même base technique :
- **⚡ Intérim IT & Tertiaire** (dès janvier 2027)
- **🎯 Alternance Septembre 2027** (IGENSIA Tech Paris — Titre RNCP Niveau 4 Technicien Systèmes & Réseaux)

## Architecture
- **Frontend** : HTML / CSS / JS Vanilla (PWA déployable sur GitHub Pages, thème sombre responsive PC & mobile).
- **Base de données** : Google Sheets (`BDD : Prospection 2027` — onglets `Interim_2027`, `Alternance_2027`, `Config`).
- **Backend** : Google Apps Script protégé par `API_TOKEN` (stocké uniquement dans `ScriptProperties` côté Google et dans `localStorage` côté navigateur — aucun secret dans ce dépôt).
- **Envoi d'emails** : envoi direct ou création de brouillon Gmail avec pièce jointe **CV PDF** récupérée automatiquement sur Google Drive, quota quotidien intégré et détection automatique des réponses Gmail.
