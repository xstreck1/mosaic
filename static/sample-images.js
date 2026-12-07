"use strict";

// Project-local bitmap examples with deliberately different styles and palettes.
async function loadDefaultSamples() {
  const samples = [
    { name: "Bright cat", style: "Pop art", file: "bright-cat.png" },
    { name: "Sci-fi robot", style: "Cartoon sci-fi", file: "cartoon-robot.png" },
    { name: "Coastal boat", style: "Natural photography", file: "realistic-boat.png" },
    { name: "Earth", style: "Flat illustration", file: "earth.png" },
    { name: "Strawberry", style: "Botanical illustration", file: "strawberry.png" }
  ];
  return loadGalleryFiles("samples", samples);
}

function loadPixelPatterns() {
  return loadGalleryFiles("patterns", [
    { name: "Pond frog", file: "pond-frog.png", patternSize: 10 },
    { name: "Scarf penguin", file: "scarf-penguin.png", patternSize: 12 },
    { name: "Striped balloon", file: "striped-balloon.png", patternSize: 14 },
    { name: "Little rocket", file: "little-rocket.png", patternSize: 16 },
    { name: "Carrot bunny", file: "carrot-bunny.png", patternSize: 18 },
    { name: "Woodland mushrooms", file: "woodland-mushrooms.png", patternSize: 19 },
    { name: "Potted sunflower", file: "potted-sunflower.png", patternSize: 21 },
    { name: "Cherry coupe", file: "cherry-coupe.png", patternSize: 23 },
    { name: "Sleepy fox", file: "sleepy-fox.png", patternSize: 24 },
    { name: "Little stegosaurus", file: "little-stegosaurus.png", patternSize: 25 },
    { name: "Harbor sailboat", file: "harbor-sailboat.png", patternSize: 27 },
    { name: "Rose cottage", file: "rose-cottage.png", patternSize: 29 }
  ]);
}

function loadGalleryFiles(folder, samples) {
  return Promise.all(samples.map(async sample => {
    const response = await fetch(`./${folder}/${sample.file}`);
    if (!response.ok) throw new Error(`Could not load ${sample.name}.`);
    return { ...sample, blob: await response.blob() };
  }));
}
