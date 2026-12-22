export function detectSpineBoundsOutliers(rows) {
  const valid = (Array.isArray(rows) ? rows : []).filter(row =>
    Number.isInteger(row?.index) &&
    [row.x, row.y, row.width, row.height].every(Number.isFinite) &&
    row.width > 0 && row.height > 0
  );
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    if (!sorted.length) return 0;
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  };
  if (valid.length < 5) {
    return { excludedIndices: [], excludedSlots: [], stats: { totalRows: valid.length, excludedCount: 0, reason: 'insufficient-attachments' } };
  }
  const medianCenterX = median(valid.map(row => row.x + row.width / 2));
  const medianCenterY = median(valid.map(row => row.y + row.height / 2));
  const medianArea = median(valid.map(row => row.width * row.height));
  const medianDimension = median(valid.flatMap(row => [row.width, row.height]));
  const areaLimit = Math.max(medianArea * 100, 100_000_000);
  const distanceLimit = Math.max(medianDimension * 8, 1_000);
  const excluded = valid.filter(row => {
    const distance = Math.hypot(row.x + row.width / 2 - medianCenterX, row.y + row.height / 2 - medianCenterY);
    return row.width * row.height > areaLimit && distance > distanceLimit;
  });
  return {
    excludedIndices: excluded.map(row => row.index),
    excludedSlots: excluded.map(row => String(row.slot || row.attachment || row.index)),
    stats: {
      totalRows: valid.length, excludedCount: excluded.length, medianArea, areaLimit,
      medianDimension, distanceLimit, medianCenterX, medianCenterY,
    },
  };
}
