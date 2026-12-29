# The Holy Thumb

A small world lives behind the glass of your phone. Nobody in it has ever looked up. Touch it, and whatever you do becomes their religion.

It is a web page with no server and no build step. It runs in Safari on an iPhone, and once hosted over HTTPS it can be added to the Home Screen and opened with no signal.

## What happens

* **They learn the wrong lesson.** If rain falls while a village is burying its spoons, that village will bury its spoons at every drought from then on. Answer those prayers and it becomes law. Burn a village and whatever it was doing is forbidden for ever.
* **They study you.** The hour you play, the side of the screen you favour and how long you stay away all turn into doctrine. None of it leaves the phone.
* **Your drawing becomes their holy sign.** Draw on the land with Sign and it is sewn on every banner.
* **Whispers decay.** Tell a village something and it is misheard, written down, and copied badly for centuries.
* **They ask you things.** Someone climbs onto a roof and puts a question to the sky. Your answer is scripture. Tell two peoples different things and their scholars will compare notes.
* **They carve you.** Out of a hill, from memory, with legs. Then it stands up. Fire, rain, life, land, sea and your Sign all do something different to it.
* **They sing.** Hymns are sung aloud in each people's own language, to a tune taken from the shape of your drawing.
* **They make a glass of their own.** There is a world in it. You can go in, and what you do there comes back out. It goes down as far as you like.
* **The sun moves.** A day passes in about four minutes: dawn, noon, golden hour, sunset, dusk, and a night with a moon, stars, crickets and lit windows. The sun button lets you drag it, hold it still, or match your own clock. They notice.
* **Turning the phone on its side** is a serious event.
* **They speak.** Each people has its own consistent language. When a people splits, the sounds shift.
* **Time passes without you.** A minute away is a year for them, up to 240 years.
* **It ends somewhere.** Keep them alive for about 500 years (roughly twelve minutes at normal speed) to find out.

## Playing

Drag to turn, pinch to come closer, tap a village to meet it. Pick a power, then hold your thumb on the land. Dragging from the empty sky, or with two fingers, always turns the world. Undo stays for eleven seconds. The world name opens your shelf of worlds; the book holds the searchable chronicle, laws, people and discoveries, with export to PDF, Word, text, CSV and a picture.

## Running it

    python3 -m http.server 8000

Then open `http://localhost:8000`. To put it on a phone, host the folder anywhere static (GitHub Pages works) and use Share, Add to Home Screen.

## Layout

| File | Job |
| --- | --- |
| `js/geo.js` | The sphere, neighbours, path finding |
| `js/lang.js` | Languages, words, sound shifts |
| `js/sim.js` | The people: farming, faith, superstition, schism, war, discovery, save format |
| `js/planet.js` | Drawing (three.js) |
| `js/ui.js` | Touch, sheets, autosave, catching up, the ending |
| `js/store.js` | Worlds in IndexedDB |
| `js/export.js` | PDF, Word, text, CSV writers |
| `js/audio.js` | Sound, synthesised live |

## Tests

    node test/sim.test.js            # fifteen whole histories, no screen
    node test/shot.js out play       # real page, phone sized; also: book, away, glass, wild, sky, hands, look

Fonts are Grenze Gotisch and Alegreya Sans (SIL OFL). three.js is MIT. Licences are in `vendor/`.

## How it is drawn

Nothing is downloaded; every texture is computed on the phone while the world loads.

* **Physical materials** (`js/shade.js`): four generated texture layers (turf, rock, sand, snow), projected from three sides and blended by height, water, forest and fire, lit by a generated evening sky.
* **Procedural instancing**: up to 38,000 blades of grass and flowers whose positions are never stored; each blade works out where it stands from its number. Trees, houses, clouds and people are instanced too.
* **Reflections**: the sea is a ball, so a flat mirror would be wrong. The world is drawn a second time turned inside out through the sphere, which gives planar style reflections on a curved sea.
* **Volumetric light** (`js/post.js`): every ray is marched through the air and checked against the sun's shadow map.
* **Emissive bloom**: windows at night, embers, lightning and your Sign are brighter than white, in an HDR frame, and spill.
* **Hours** (`js/sky.js`): eleven moments of the day, each with its own sky, light, haze and exposure, blended. Reflections are relit as the hour changes.
* **Grade**: filmic tone curve, plum shadows, honey lights, colder and flatter while there is a war.

The picture has four quality levels. It starts at the third and moves by itself to hold the frame rate; the list of worlds has a button to pin it. WebGL 2 is required (iOS 15 or later).
