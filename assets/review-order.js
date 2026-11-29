(function attachReviewOrder(global) {
  function hashSeed(value) {
    let hash = 2166136261;
    for (let index = 0; index < value.length; index += 1) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  function seededRandom(seed) {
    let value = seed >>> 0;
    return function nextRandom() {
      value = (value + 0x6d2b79f5) >>> 0;
      let mixed = value;
      mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
      mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
  }

  function caseOrder(caseIds, datasetId, reviewerKey) {
    const order = caseIds.map((_, index) => index);
    if (!reviewerKey || reviewerKey === "pending" || reviewerKey === "capture") return order;

    const random = seededRandom(hashSeed(`${datasetId}\u0000${reviewerKey}`));
    for (let index = order.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(random() * (index + 1));
      [order[index], order[swapIndex]] = [order[swapIndex], order[index]];
    }
    return order;
  }

  global.ReviewOrder = Object.freeze({ caseOrder });
})(globalThis);
