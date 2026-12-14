SPEC := packaging/fedora/sourisboard.spec
VERSION := $(shell awk '/^Version:/ {print $$2; exit}' $(SPEC))
TAG := v$(VERSION)
RPM_NAME := SourisBoard-$(VERSION)-1.x86_64.rpm
RELEASE_BASE := https://github.com/SourisCG/SourisBoard/releases/download/$(TAG)
API_URL := https://api.github.com/repos/SourisCG/SourisBoard/releases/tags/$(TAG)

outdir ?= .

.PHONY: srpm

srpm:
	@set -euo pipefail; \
	workdir=$$(mktemp -d); \
	trap 'rm -rf "$$workdir"' EXIT; \
	mkdir -p "$$workdir/SOURCES" "$$workdir/SRPMS"; \
	rpm_dest="$$workdir/SOURCES/$(RPM_NAME)"; \
	if ! curl -fsSL "$(RELEASE_BASE)/$(RPM_NAME)" -o "$$rpm_dest"; then \
	  asset_url=$$(curl -fsSL "$(API_URL)" | python3 -c 'import json,sys; data=json.load(sys.stdin); print(next((a["browser_download_url"] for a in data.get("assets", []) if a.get("name","").endswith(".x86_64.rpm")), ""))'); \
	  test -n "$$asset_url"; \
	  curl -fsSL "$$asset_url" -o "$$rpm_dest"; \
	fi; \
	curl -fsSL "$(RELEASE_BASE)/SHA256SUMS.txt" -o "$$workdir/SHA256SUMS.txt"; \
	expected=$$(grep -E '(^|[ /])[^ ]*\.x86_64\.rpm$$' "$$workdir/SHA256SUMS.txt" | awk '{print $$1; exit}' || true); \
	if [ -z "$$expected" ]; then \
	  echo "Missing SHA-256 entry for .x86_64.rpm in SHA256SUMS.txt" >&2; \
	  exit 1; \
	fi; \
	actual=$$(sha256sum "$$rpm_dest" | awk '{print $$1}'); \
	if [ "$$actual" != "$$expected" ]; then \
	  echo "SHA-256 mismatch: expected $$expected, got $$actual" >&2; \
	  exit 1; \
	fi; \
	cp -p packaging/fedora/sourisboard.desktop "$$workdir/SOURCES/"; \
	cp -p packaging/fedora/dev.souriscg.sourisboard.metainfo.xml "$$workdir/SOURCES/"; \
	cp -p LICENSE "$$workdir/SOURCES/"; \
	rpmbuild -bs \
	  --define "_topdir $$workdir" \
	  --define "_sourcedir $$workdir/SOURCES" \
	  --define "_srcrpmdir $(abspath $(outdir))" \
	  "$(SPEC)"
