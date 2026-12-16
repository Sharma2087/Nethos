# Third-party notices

The MIT license in this repository covers original Nethos code and documentation. Dependencies and fonts retain their own licenses. Product names identify compatible tools. Nethos is independent of their vendors.

## Product marks

The [local product icons](ui/public/marks/) come from [SVG Logos by Gil Barbara](https://github.com/gilbarbara/logos) via `@iconify-json/logos` 1.2.21 (CC0-1.0), except for the blue Microsoft Outlook mark from [Simple Icons 11.15.0](https://github.com/simple-icons/simple-icons/tree/11.15.0) (CC0-1.0). Names and marks belong to their respective owners. They identify integrations and do not imply endorsement.

## Field guide

The unmodified Bricolage Grotesque, Instrument Sans and Geist Mono files in [the font directory](docs/field-guide/fonts/) include their copyright and SIL Open Font License texts. See the [guide design notes](docs/field-guide/DESIGN.md) for provenance and rebuild instructions.

## Desktop

The [lockfile](package-lock.json) identifies package versions, tarball locations and integrity hashes. Dependencies are installed separately by npm. The Mac packaging step generates an inventory and copies license texts into `Contents/Resources/app/dist/THIRD_PARTY_NOTICES.txt`. Retain Electron's license and Chromium notices with any binary distribution. Review the actual bundled components and redistribution obligations before distributing binaries.

- Mermaid is MIT licensed. Its dependency [elkjs](https://github.com/kieler/elkjs) has separate EPL-2.0 or GPL-3.0-or-later terms. See the corresponding package in the lockfile and its upstream source.
- Khroma 2.1.0 supplies an MIT license file even though its manifest omits the license field.
- Standard Webhooks 1.1.1 declares MIT and omits the text from its npm archive. The [included notice](licenses/standardwebhooks-MIT.txt) comes from [the upstream JavaScript library](https://github.com/standard-webhooks/standard-webhooks/blob/main/libraries/javascript/LICENSE).

## Optional companion

Nethos Remote has a separate source archive, dependency lockfile and install procedure. Its dependencies are outside the desktop install.
