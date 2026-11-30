# Pull Request

## Summary

<!-- Describe what this PR changes and why. -->

## Type of Change

- [ ] Bug fix
- [ ] New feature / enhancement
- [ ] Documentation / localization
- [ ] Build / CI / maintenance

## Checklist

- [ ] No personal databases (`*.db`), scans, secrets, or hardcoded local paths (`C:\Users\...`) are included.
- [ ] No unverified third-party artwork or restricted binaries are added.
- [ ] Frontend typecheck & build pass (`npx tsc --noEmit && npm run build`).
- [ ] Rust checks pass (`cargo fmt --check`, `cargo clippy -- -D warnings`, `cargo test`).
