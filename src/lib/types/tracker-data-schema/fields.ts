import {
  brand,
  finite,
  number,
  picklist,
  pipe,
  strictObject,
  string,
  tupleWithRest,
} from "valibot";
import type { GenericSchema } from "valibot";

import { CRAFTING_STATION_IDS, SEASONS, WEATHERS } from "../tracker-data.js";

const id = <const Name extends string>(name: Name) => pipe(string(), brand(name));

const finiteNumber = pipe(number(), finite());

const nonEmpty = <Schema extends GenericSchema>(schema: Schema) => tupleWithRest([schema], schema);

const season = picklist(SEASONS);

const weather = picklist(WEATHERS);

const questType = picklist(["cooking", "crown", "fetch", "heart", "mission", "story"]);

const craftingStationId = picklist(CRAFTING_STATION_IDS);

const DaySchema = strictObject({ day: finiteNumber, season });

const LevelRangeSchema = strictObject({ end: finiteNumber, start: finiteNumber });

export {
  craftingStationId,
  DaySchema,
  finiteNumber,
  id,
  LevelRangeSchema,
  nonEmpty,
  questType,
  season,
  weather,
};
