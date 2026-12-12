# Feature map

The feature-map skill records what a product does for its business, and builds a product manual from that record.

## Language

**Task**:
Something a person does with the product, as the manual names it. Each **Task** is one feature in the map.
_Avoid_: Feature (on reader-facing pages), and "task" alone for the map's exploration tasks

**Module**:
A place where people use the product, such as a portal for suppliers or a portal for staff. One **Module** can open several business areas.
_Avoid_: Component (a part the product is built from, shown only in the developer copy), app, system

**Release**:
A version of the product a person has named, pinned to one source commit the map is synchronized to. Readers see it as a version in the manual.
_Avoid_: Version (except on reader-facing pages), tag, product version

**Release line**:
A branch whose **Releases** follow on from each other. A sub-release cut from an older **Release** starts a line of its own.
_Avoid_: Release branch, stream

**Setup**:
The settings that decide how the product runs for one organisation, as read on a date. Where each client has its own installation, a **Setup** is that installation's settings. A manual built for a **Setup** shows only its routes.
_Avoid_: Configuration, profile, deployment

**Draft**:
The changes since a line's last **Release** that readers would notice, each with a plain-words note. Naming a **Release** freezes it.
_Avoid_: Unreleased changes, pending release
