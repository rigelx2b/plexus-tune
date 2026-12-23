# Plexus Tune — Minecraft server tuner

`tune.plexusmc.net`. Enter the PC's RAM, players, mods, server software and Minecraft version, and the page gives:

- the heap size, with the estimate behind it and a warning when the PC is short of RAM
- JVM flags: Aikar's G1 flags (with the 12 GB+ variant), or ZGC on Java 21+, and Compact Object Headers on Java 25
- ready-to-use `run.bat` / `start.sh`, or `user_jvm_args.txt` for Forge and NeoForge
- `server.properties` suggestions, and a merge into a pasted file that keeps every other line

Everything runs in the browser. Nothing is uploaded. Korean and English, light and dark.

## Layout

| Path | What it is |
| --- | --- |
| `site/` | The static site, deployed as is (no build step) |
| `site/js/tune.js` | The rules. Pure functions, no DOM |
| `site/js/i18n.js` | Korean and English text, including every reason and note the rules return |
| `site/js/app.js` | Form, rendering, copy and download |
| `test/` | `node --test` tests for the rules and the text table |

## Develop

```sh
npm test            # rules and text table
npm run serve       # http://localhost:8080
```

`?theme=dark|light` and `?lang=ko|en` override the saved choice for one visit.

## Where the numbers come from

- Aikar's flags as PaperMC's docs publish them. Checked that OpenJDK 21 and 25 start with every flag the page can
  produce and print no warning, except `-XX:+ZGenerational`, which Java 24+ ignores and the page leaves out there.
- Java versions follow Mojang's launcher metadata: 17 for 1.20–1.20.4, 21 for 1.20.5–1.21.11, 25 for 26.1+.
  Plexus always needs 25.
- The heap estimate (`memoryPlan` in `tune.js`) is a rule of thumb from common hosting advice, not a measurement.
  The page says so and points to spark for checking.

## License

MIT, see [LICENSE](LICENSE). Third-party parts are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.
