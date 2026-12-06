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
    { name: "Sleepy fox", file: "sleepy-fox.png" },
    { name: "Cherry coupe", file: "cherry-coupe.png" },
    { name: "Rose cottage", file: "rose-cottage.png" },
    { name: "Carrot bunny", file: "carrot-bunny.png" },
    { name: "Pond frog", file: "pond-frog.png" },
    { name: "Harbor sailboat", file: "harbor-sailboat.png" },
    { name: "Scarf penguin", file: "scarf-penguin.png" },
    { name: "Little rocket", file: "little-rocket.png" },
    { name: "Woodland mushrooms", file: "woodland-mushrooms.png" },
    { name: "Little stegosaurus", file: "little-stegosaurus.png" },
    { name: "Potted sunflower", file: "potted-sunflower.png" },
    { name: "Striped balloon", file: "striped-balloon.png" }
  ]);
}

function loadGalleryFiles(folder, samples) {
  return Promise.all(samples.map(async sample => {
    const response = await fetch(`./${folder}/${sample.file}`);
    if (!response.ok) throw new Error(`Could not load ${sample.name}.`);
    return { ...sample, blob: await response.blob() };
  }));
}
