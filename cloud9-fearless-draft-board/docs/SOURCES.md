# Sources, data and attribution

## Champion data

- **Source:** Riot Games Data Dragon — `https://ddragon.leagueoflegends.com/cdn/16.24.1/data/en_US/champion.json`
- **Patch:** 16.24.1 (see `data/patch.json`) · **Fetched:** 2026-12-31 · **Count:** 173 champions
- **Icons:** `https://ddragon.leagueoflegends.com/cdn/16.24.1/img/champion/{Champion}.png`, bundled under `assets/champions/` so the board works offline.
- **Fields kept:** `id`, `key`, `name`, `title`, `tags` (Data Dragon assigned roles).

Data Dragon is Riot Games' official static data product for community sites; it is used here for a
non-commercial coaching/hackathon tool. Riot's policy for community projects:
https://developer.riotgames.com/policies/general

> League of Legends and Riot Games are trademarks or registered trademarks of Riot Games, Inc.
> This project isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games
> or anyone officially involved in producing or managing League of Legends.

## Esports data

GRID esports data is **optional** for Category 2 and is not included in this version.
The roadmap uses GRID draft history only as an optional input for tendency analysis.

## Draft rules references

- Standard competitive draft order (20 actions: 6 bans, 6 picks, 4 bans, 4 picks; Blue/Red as in LoL esports).
- Fearless Draft / Global Ban (LCK convention, 2025 season): champions picked in an earlier game of the
  series cannot be picked again by either team in later games; bans reset every game. The board
  implements this as the default `picks` scope and offers a stricter `picksAndBans` option.

## Licence

MIT (repository root `LICENSE`, © 2026 NiceFarm). The bundled runtime is none — this project has no
third-party code dependencies.
