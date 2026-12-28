// Apply the same validation and size limits as the live client before any write.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { validFeed, validWeekly, validPhotos } from "../js/trend-schema.js";
import { STARTER_DISHES } from "../js/seed.js";

const directory = process.argv[2];
for (const [file, valid] of Object.entries({ weekly: validWeekly, trending: validFeed, photos: validPhotos })) {
  const data = readFileSync(join(directory, file + ".json"));
  if (data.length > (file === "trending" ? 200000 : 500000) || !valid(JSON.parse(data))) {
    throw new Error("Invalid " + file + " edition");
  }
}
console.log(JSON.stringify(STARTER_DISHES.map(({ seedKey, name }) => [seedKey, name])));
