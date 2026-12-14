%global debug_package %{nil}
%global __strip /bin/true

Name:           sourisboard
Version:        1.2.0
Release:        1%{?dist}
Summary:        Local-first Markdown notes, Excalidraw drawings, and canvases
License:        GPL-3.0-only
URL:            https://github.com/SourisCG/SourisBoard
ExclusiveArch:  x86_64

Source0:        SourisBoard-%{version}-1.x86_64.rpm
Source1:        sourisboard.desktop
Source2:        dev.souriscg.sourisboard.metainfo.xml
Source3:        LICENSE

BuildRequires:  cpio
BuildRequires:  desktop-file-utils
BuildRequires:  rpm

Requires:       webkit2gtk4.1
Requires:       gtk3
Requires:       libayatana-appindicator-gtk3
Requires:       xdg-desktop-portal

%description
SourisBoard is a local-first desktop workspace for Markdown notes,
Excalidraw drawings, and visual canvases with optional Google Drive sync
and live drawing collaboration.

%prep
%setup -c -T
cp -p %{SOURCE3} LICENSE

%build
# Repackaged from the official release binary.

%install
rm -rf %{buildroot}
mkdir -p _extract
(cd _extract && rpm2cpio %{SOURCE0} | cpio -idmv)

BIN_PATH=""
for candidate in _extract/usr/bin/sourisboard _extract/usr/bin/SourisBoard; do
  if [ -f "$candidate" ]; then
    BIN_PATH="$candidate"
    break
  fi
done
if [ -z "$BIN_PATH" ]; then
  echo "Could not find sourisboard binary inside %{SOURCE0}" >&2
  exit 1
fi

install -Dm755 "$BIN_PATH" %{buildroot}%{_bindir}/sourisboard

if [ -d _extract/usr/share/icons/hicolor ]; then
  mkdir -p %{buildroot}%{_datadir}/icons/hicolor
  cp -a _extract/usr/share/icons/hicolor/. %{buildroot}%{_datadir}/icons/hicolor/
fi

desktop-file-install \
  --dir=%{buildroot}%{_datadir}/applications \
  %{SOURCE1}

install -Dm644 %{SOURCE2} \
  %{buildroot}%{_datadir}/metainfo/dev.souriscg.sourisboard.metainfo.xml

%files
%license LICENSE
%{_bindir}/sourisboard
%{_datadir}/applications/sourisboard.desktop
%{_datadir}/metainfo/dev.souriscg.sourisboard.metainfo.xml
%{_datadir}/icons/hicolor/*/apps/*

%changelog
* Mon Dec 14 2026 SourisBoard Contributors <noreply@souriscg.dev> - 1.2.0-1
- Release 1.2.0

* Mon Dec 14 2026 SourisBoard Contributors <noreply@souriscg.dev> - 1.1.0-1
- Release 1.1.0

* Sun Dec 13 2026 SourisBoard Contributors <noreply@souriscg.dev> - 1.0.0-1
- Release 1.0.0
