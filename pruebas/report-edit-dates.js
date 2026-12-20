/* Edit time and camera capture time are tracked independently. */
(() => {
  "use strict";

  const key = (...parts) => JSON.stringify(parts);
  const isEmpty = value => value === undefined || value === null || value === "";
  const same = (a, b) => a === b || (isEmpty(a) && isEmpty(b)) ||
    (a && b && typeof a === "object" && typeof b === "object" && JSON.stringify(a) === JSON.stringify(b));

  function detailIds(details) {
    if (!Array.isArray(details)) return [];
    return details.map((detail, index) => ({...detail, id: detail.id || "legacy-" + index}));
  }

  function reportValues(report) {
    const values = new Map();
    const collect = (group, entries) => {
      for (const [name, value] of Object.entries(entries || {})) values.set(key(...group, name), value);
    };
    for (const group of ["fields", "photos", "work", "centering"]) collect([group], report?.[group]);
    for (const side of ["before", "after"]) collect(["ratings", side], report?.ratings?.[side]);
    for (const name of ["clientFolder", "lotFolder", "budgetManualOverride", "finalManualOverride"]) {
      if (report && name in report) values.set(key(name), report[name]);
    }
    for (const detail of detailIds(report?.restorationDetails)) {
      const group = ["restorationDetails", detail.id];
      values.set(key(...group), true);
      for (const name of ["text", "before", "after"]) values.set(key(...group, name), detail[name]);
    }
    return values;
  }

  function stamp(report, previous, now, choices = {}) {
    if (Array.isArray(report.restorationDetails)) report.restorationDetails = detailIds(report.restorationDetails);
    const before = reportValues(previous), after = reportValues(report);
    const entries = {...previous?.editDates?.entries};
    const ratingEdits = choices.ratings || {};
    const photoEdits = choices.photos || {};
    for (const path of new Set([...before.keys(), ...after.keys()])) {
      const old = before.get(path), value = after.get(path);
      const isRating = path.startsWith('["ratings",');
      const photo = photoEdits[path];
      const explicitRating = isRating && ratingEdits[path] && !isEmpty(value);
      if (same(old, value) && !photo && !explicitRating) continue;
      if (!before.has(path) && !photo && !explicitRating &&
          (isEmpty(value) || (isRating && value === 0) || value === false)) continue;
      const changed = {at:photo?.assignedAt || (explicitRating ? ratingEdits[path] : choices.fields?.[path] || now)};
      if (isEmpty(value)) changed.cleared = true;
      if (photo?.capture && !changed.cleared) changed.capture = photo.capture;
      entries[path] = changed;
    }
    report.createdAt = previous?.createdAt || report.createdAt || now;
    report.editDates = {version:1, entries};
    return report;
  }

  async function photoEdit(file, assignedAt = new Date().toISOString()) {
    const entry = {assignedAt};
    if (!window.exifr?.parse) return entry;
    try {
      const meta = await window.exifr.parse(file, {
        tiff:true,
        reviveValues:false
      });
      const date = typeof meta?.DateTimeOriginal === "string" &&
        /^(\d{4}):(\d{2}):(\d{2}) (\d{2}:\d{2}:\d{2})$/.exec(meta.DateTimeOriginal.trim());
      if (!date) return entry;
      const localTime = date[1] + "-" + date[2] + "-" + date[3] + "T" + date[4];
      const offset = typeof meta.OffsetTimeOriginal === "string" ? meta.OffsetTimeOriginal.trim() : "";
      const utc = /^[+-]\d{2}:\d{2}$/.test(offset) ? Date.parse(localTime + offset) : NaN;
      entry.capture = Number.isFinite(utc) ? {localTime, offset, at:new Date(utc).toISOString()} : {localTime};
    } catch (error) {
      console.debug("La foto no tiene una fecha de captura disponible", error);
    }
    return entry;
  }

  window.ColosseumEditDates = Object.freeze({key, detailIds, stamp, photoEdit});
})();
