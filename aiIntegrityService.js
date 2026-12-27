/**
 * AI Content Integrity & Anti-Promotion Engine
 *
 * Scope of what this engine can actually verify:
 *  1. Media metadata signatures written by known generative tools / C2PA manifests.
 *  2. Review-text patterns that indicate repetitive or extreme promotional language.
 *
 * It does NOT run a deepfake or forgery model. Any result is therefore reported
 * as "no marker detected" rather than "verified authentic".
 */

function detectAIAlteration(mediaStr) {
  if (!mediaStr || typeof mediaStr !== 'string') {
    return {
      isAltered: false,
      signatureFound: false,
      confidence: null,
      metadataAvailable: false,
      note: 'No media metadata was available to scan.'
    };
  }

  const dataUrl = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(mediaStr);
  if (!dataUrl) {
    return {
      isAltered: false,
      signatureFound: false,
      confidence: null,
      metadataAvailable: false,
      note: 'Image metadata was not available for inspection. No authenticity conclusion can be made.'
    };
  }

  let str;
  try {
    // Metadata strings are near the start of common image formats. Bound the
    // scan so a large upload cannot block the request or exhaust memory.
    str = Buffer.from(dataUrl[1].slice(0, 2796204), 'base64').subarray(0, 2 * 1024 * 1024).toString('latin1').toLowerCase();
  } catch (_) {
    return {
      isAltered: false,
      signatureFound: false,
      confidence: null,
      metadataAvailable: false,
      note: 'Image metadata could not be decoded safely.'
    };
  }

  // Real, checkable signatures embedded by generative tools and C2PA manifests.
  const isSyntheticArtifact = str.includes('c2pa') ||
                              str.includes('stable-diffusion') ||
                              str.includes('midjourney') ||
                              str.includes('dall-e') ||
                              str.includes('generativeai') ||
                              (str.length > 50000 && str.includes('software') && str.includes('adobe photoshop cc 2026'));

  if (isSyntheticArtifact) {
    return {
      isAltered: true,
      signatureFound: true,
      confidence: null,
      metadataAvailable: true,
      note: 'A generative-tool or C2PA marker string was found in readable image metadata; this is not a calibrated model result.'
    };
  }

  return {
    isAltered: false,
    signatureFound: false,
    confidence: null,
    metadataAvailable: true,
    note: 'No marker string was found in the scanned metadata. This limited check cannot confirm the image is unaltered.'
  };
}

function analyzePromotionBias(postData, userHistory) {
  const asText = value => typeof value === 'string' ? value.toLowerCase() : '';
  const description = asText(postData.description);
  const hotelName = asText(postData.hotel_name);
  const foodPlace = asText(postData.food_place);
  const hotelFeedback = asText(postData.hotel_feedback);
  const foodFeedback = asText(postData.food_feedback);

  // Extreme sentiment bias indicators
  const spamKeywords = ['best ever', '100% recommended', 'must visit guaranteed', '10/10 perfect', 'worst ever scam', 'don\'t ever go', 'horrible terrible'];
  let extremeKeywordCount = 0;
  spamKeywords.forEach(kw => {
    if (description.includes(kw) || hotelFeedback.includes(kw) || foodFeedback.includes(kw)) {
      extremeKeywordCount++;
    }
  });

  // Check user history for repetitive single-entity targeting
  let repetitiveTargetCount = 0;
  if (Array.isArray(userHistory) && userHistory.length > 0) {
    userHistory.forEach(pastPost => {
      const pastHotel = asText(pastPost.hotel_name);
      const pastFood = asText(pastPost.food_place);
      if ((hotelName && pastHotel === hotelName) || (foodPlace && pastFood === foodPlace)) {
        repetitiveTargetCount++;
      }
    });
  }

  // Determine promotion status
  if (repetitiveTargetCount >= 2 || extremeKeywordCount >= 3) {
    return {
      status: "Suspicious Review Pattern ⚠️",
      scoreDeduction: 25,
      reason: repetitiveTargetCount >= 2
        ? "Repetitive promotional posts targeting the same business entity"
        : "Extreme sentiment bias detected in review text"
    };
  }

  // Whole-word match only, so ordinary words like "adventure" are not flagged.
  const sponsoredPattern = /\b(sponsored|paid partnership|advertisement|advertising|collab(oration)?|promoted post)\b/;
  if (sponsoredPattern.test(description)) {
    return {
      status: "Sponsored / Commercial Post 📢",
      scoreDeduction: 5,
      reason: "Self-declared promotional or commercial content"
    };
  }

  return {
    status: "No Promotion Pattern Detected 🌿",
    scoreDeduction: 0,
    reason: "No repetitive or extreme promotional pattern found in this post"
  };
}

function analyzePostIntegrity(postData, userHistory, authorInfo) {
  postData = postData && typeof postData === 'object' ? postData : {};
  const alterationCheck = detectAIAlteration(postData.media);
  const biasCheck = analyzePromotionBias(postData, userHistory);

  // Do not manufacture a score when image metadata cannot be inspected.
  let trustScore = alterationCheck.metadataAvailable
    ? (alterationCheck.signatureFound ? 50 : 70)
    : null;
  if (trustScore !== null) trustScore -= biasCheck.scoreDeduction;

  // Boost for Aadhaar-verified Pro Creators
  const isProCreator = authorInfo && authorInfo.is_verified_pro === true;
  if (trustScore !== null && isProCreator) {
    trustScore = Math.min(99, trustScore + 10);
  }

  if (trustScore !== null) trustScore = Math.max(25, Math.min(99, trustScore));

  let badge = "No Synthetic Markers Detected 🛡️";
  let badgeColor = "emerald";

  if (alterationCheck.signatureFound) {
    badge = "Synthetic Media Signature Flagged 🚨";
    badgeColor = "red";
  } else if (trustScore !== null && trustScore < 60) {
    badge = "Suspicious Review Pattern ⚠️";
    badgeColor = "amber";
  }

  if (trustScore === null) {
    badge = 'Metadata Check Unavailable';
    badgeColor = 'slate';
  }

  return {
    trustScore,
    isAiAltered: alterationCheck.isAltered,
    signatureFound: alterationCheck.signatureFound,
    alterationNote: alterationCheck.note,
    promotionStatus: biasCheck.status,
    promotionReason: biasCheck.reason,
    badge,
    badgeColor,
    isProAuthor: isProCreator
  };
}

module.exports = {
  detectAIAlteration,
  analyzePromotionBias,
  analyzePostIntegrity
};
