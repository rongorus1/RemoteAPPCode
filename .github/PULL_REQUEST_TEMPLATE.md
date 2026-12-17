## Qué cambia

Describe brevemente el cambio y su motivo. Enlaza el issue relacionado (`#123`) si existe.

## Tipo de cambio

- [ ] Corrección de error
- [ ] Nueva funcionalidad
- [ ] Refactor / mantenimiento
- [ ] Documentación
- [ ] CI / build

## Cómo se probó

- [ ] `cd app && node scripts/smoke.mjs` → 23/23 PASS
- [ ] `cd app/android && gradlew.bat assembleDebug` (o `./gradlew assembleDebug`) sin errores
- [ ] Revisé que no haya errores de consola ni violaciones de CSP
- [ ] Adjunté capturas si cambió la UI

## Checklist

- [ ] El cambio está centrado y es pequeño/revisable
- [ ] No incluyo tokens, contraseñas, keystores, endpoints privados ni binarios generados
- [ ] Actualicé `CHANGELOG.md` si el cambio afecta al usuario
- [ ] Actualicé documentación/pruebas relevantes
- [ ] No subí la versión ni creé tags salvo que el mantenedor lo haya pedido
