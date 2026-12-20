## Summary

- Briefly describe what changed and why.

## Checklist

- [ ] `npm run lint` (`tsc --noEmit`) passes with zero errors
- [ ] `npm test` passes (ECU safety & identification suites)
- [ ] `npm run build` succeeds
- [ ] No secrets, `.env` files, or unverified customer binaries committed
- [ ] Binary modifications preserve safety guards and fail-closed `UNKNOWN_ECU` behavior
