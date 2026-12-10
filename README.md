<picture><source media="(max-width: 700px) and (prefers-color-scheme: dark)" srcset=".github/header-narrow-dark.svg"><source media="(max-width: 700px)" srcset=".github/header-narrow-light.svg"><source media="(prefers-color-scheme: dark)" srcset=".github/header-wide-dark.svg"><img src=".github/header-wide-light.svg" width="100%" alt="EOGuessr. A daily game that teaches you to read the planet from space."></picture>

**[Play at eoguessr.app](https://eoguessr.app)**

![The EOGuessr home screen, with the night lights layer over Galicia](.github/assets/play.jpg)

EOGuessr is a daily geography game played with satellite data. Each round hides a real place on Earth.

Instead of a photo you get data layers, such as vegetation from Sentinel-2, terrain from the Copernicus elevation model, thermal data from Sentinel-3 and night lights from NASA. Each layer you open costs points. When you think you know the place, you drop a pin on the map.

There is a daily round that is the same for everyone, plus practice, blitz, duels and tournaments. The game is in English, Spanish and Galician. Every scientific claim in the game is reviewed in [docs/VERACIDAD-CIENTIFICA.md](docs/VERACIDAD-CIENTIFICA.md), in Spanish.

## Built with

HTML and JavaScript with no build step, serverless functions on Vercel and Supabase for accounts, scores and tournaments. Satellite images come from Copernicus through Sentinel Hub and from NASA GIBS.

## Run it

```bash
npm install
npm run dev
```

Then open http://localhost:5173. Live satellite images need free Copernicus credentials in `.env.local`. Without them, the game uses layers generated from the same data.

## How it was made

I designed the game, chose the satellite layers and decided how rounds, points and modes work. The code was written by AI coding agents working from my instructions. I reviewed what they produced, set the checks it has to pass and tested it before publishing. Code comments are in Spanish.

This repository is a public snapshot. Development happens in a private repository, so the history here starts at the published version.

## Licence

No licence yet, so all rights are reserved. Copernicus data is free and open, and NASA GIBS imagery is public.

Made by [Michael Cebral](https://mcebral.com) in Lugo, Galicia.
