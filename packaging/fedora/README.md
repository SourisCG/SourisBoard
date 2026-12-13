# Fedora COPR Packaging

`SourisBoard` is packaged for Fedora COPR via `.copr/Makefile` and `packaging/fedora/sourisboard.spec`, which repackage the official checksummed GitHub Release `.x86_64.rpm` without storing any OAuth credentials in Git.

## Installing from COPR

```bash
sudo dnf copr enable souriscg/sourisboard
sudo dnf install sourisboard
```

## COPR Repository Setup

1. Create a new COPR project (for example `sourisboard`) targeting Fedora `x86_64` chroots (e.g. `fedora-41-x86_64`, `fedora-42-x86_64`, `fedora-rawhide-x86_64`).
2. Add a package named `sourisboard` with source type **SCM**:
   - **Clone URL**: `https://github.com/SourisCG/SourisBoard.git`
   - **Build SRPM with**: `make_srpm`
   - **Enable internet access during SRPM/build**: enabled (so `.copr/Makefile` can download the GitHub Release RPM and `SHA256SUMS.txt`).
3. Publish the GitHub Release tag `v1.0.0` (with `.x86_64.rpm` and `SHA256SUMS.txt`), then trigger a build in COPR.

## Google Drive OAuth in COPR builds

- Official GitHub Release binaries include the built-in Google OAuth defaults injected at CI build time (never committed to Git).
- If you build from source without CI secrets or want to use your own Google Cloud Desktop OAuth app, open **Drive → Advanced → Change Client ID** inside SourisBoard and paste your Client ID.
