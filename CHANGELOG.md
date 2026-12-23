# Changelog

All notable changes to this project are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0] - 2026-12-23

### Added

- A VHF band with news and talk stations, sent over a simulated radio link that weakens with distance.
- A DIGITAL key (`D`) that sends the same speech as [Escher](https://github.com/ibelinp/escher-vocoder),
  a neural voice mode that stays clear where FM is only noise. Fast machines get the full weights,
  others Escher Lite.
- VHF and DIGITAL keys and a fourth scale on the radio. The dial is taller and the grille shorter.
- Unit tests for the compiled link and a browser check for VHF.

### Changed

- The numbers on the bottom scale no longer hide behind the frame.
- The one-file version is 14 MB (was 7), as it has Escher Lite inside.

## [0.1.0] - 2026-12-20

### Added

- A 1950s tube table radio modelled with Forma: rosewood cabinet, grille cloth, glass dial, magic
  eye, two knobs, five piano keys, chassis, five tubes, back panel and mains cord.
- Real stations from Radio Browser on three bands by distance: FM from your country, MW within
  2,000 km, SW one per country worldwide, with names printed on the glass.
- Static between stations from an AudioWorklet, an FM capture model, AM whistles, MW night
  propagation, SW fading, dead carriers for streams that fail.
- A receiver chain with tube saturation, a small speaker, a room and mains hum, and a tube
  warm-up of about ten seconds.
- Knob drag with a flywheel, dial-cord backlash, keyboard control, a control strip, a country
  picker, day and evening light, camera views and settings kept between visits.
- Photo mode: the scene path traced on WebGPU.
- A flat dial when WebGL is missing, and a one-file build that runs from a double-click.
