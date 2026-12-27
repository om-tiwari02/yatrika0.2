const fs = require('fs');
const path = require('path');

const ENV_FILE = path.join(__dirname, '.env');

// Simple .env parser and writer without external dependency
function loadEnv() {
  if (fs.existsSync(ENV_FILE)) {
    try {
      const content = fs.readFileSync(ENV_FILE, 'utf8');
      content.split('\n').forEach(line => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) return;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx !== -1) {
          const key = trimmed.substring(0, eqIdx).trim();
          let val = trimmed.substring(eqIdx + 1).trim();
          if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
          }
          if ((!process.env[key] || !process.env[key].trim()) && val) process.env[key] = val;
        }
      });
    } catch (e) {
      console.warn('Could not read .env file:', e.message);
    }
  }
}

loadEnv();

function saveGroqKey(apiKey) {
  let lines = [];
  if (fs.existsSync(ENV_FILE)) {
    lines = fs.readFileSync(ENV_FILE, 'utf8').split('\n');
  }
  let found = false;
  lines = lines.map(line => {
    if (line.trim().startsWith('GROQ_API_KEY=')) {
      found = true;
      return `GROQ_API_KEY="${apiKey}"`;
    }
    return line;
  });
  if (!found) {
    lines.push(`GROQ_API_KEY="${apiKey}"`);
  }
  fs.writeFileSync(ENV_FILE, lines.join('\n'), 'utf8');
  process.env.GROQ_API_KEY = apiKey;
}

function getGroqKeyStatus() {
  const key = process.env.GROQ_API_KEY || '';
  if (!key) return { configured: false, masked: null };
  const masked = key.length > 8 ? `${key.substring(0, 4)}...${key.substring(key.length - 4)}` : '****';
  return { configured: true, masked };
}

function shortText(value, maxLength = 300) {
  return typeof value === 'string' ? value.slice(0, maxLength) : '';
}

// Search DB posts for matching destination or coordinates
function searchPlatformPosts(destination, db) {
  if (!db || !db.posts || !Array.isArray(db.posts)) return [];
  const query = (destination || '').toLowerCase().trim();
  if (!query) return [];

  const queryTerms = query.split(/[\s,]+/).filter(t => t.length > 2);

  return db.posts.filter(post => {
    const loc = String(post.location || '').toLowerCase();
    const desc = String(post.description || '').toLowerCase();
    const foodPlace = String(post.food_place || '').toLowerCase();
    const foodLoc = String(post.food_location || '').toLowerCase();
    const mustVisit = String(post.must_visit_name || '').toLowerCase();
    const hotel = String(post.hotel_name || '').toLowerCase();

    // Direct match
    if (loc.includes(query) || foodLoc.includes(query) || desc.includes(query) || foodPlace.includes(query) || mustVisit.includes(query) || hotel.includes(query)) {
      return true;
    }

    // Term-by-term match
    if (queryTerms.some(term => loc.includes(term) || desc.includes(term) || mustVisit.includes(term) || foodPlace.includes(term))) {
      return true;
    }

    return false;
  });
}

// Extract signals from matched platform posts
function extractInfluencerSignals(matchedPosts) {
  if (!matchedPosts || matchedPosts.length === 0) return null;

  const boundedPosts = matchedPosts.slice(0, 20).map(post => {
    const bounded = { ...post };
    ['username', 'location', 'description', 'hotel_name', 'hotel_feedback', 'hotel_contact',
      'transport_type', 'transport_price', 'transport_contact', 'route_desc', 'route_cost',
      'food_place', 'food_location', 'food_price', 'food_feedback', 'must_visit_name',
      'must_visit_transport'].forEach(key => { bounded[key] = shortText(post[key]); });
    return bounded;
  });

  const stays = [];
  const transports = [];
  const routes = [];
  const foods = [];
  const spots = [];
  const influencers = new Set();

  boundedPosts.forEach(post => {
    if (post.username) influencers.add(post.username);

    if (post.hotel_name || post.hotel_feedback) {
      stays.push({
        name: shortText(post.hotel_name || 'Community Stay', 160),
        note: shortText(post.hotel_feedback || 'Shared by a community traveler.'),
        contact: shortText(post.hotel_contact || 'Available via platform community.', 160),
        influencer: shortText(post.username, 80)
      });
    }

    if (post.transport_type) {
      transports.push({
        type: shortText(post.transport_type, 120),
        price: shortText(post.transport_price || 'Local rate', 120),
        contact: shortText(post.transport_contact || 'Local pickup point', 160),
        influencer: shortText(post.username, 80)
      });
    }

    if (post.route_desc) {
      routes.push({
        description: shortText(post.route_desc),
        cost: shortText(post.route_cost || 'N/A', 120),
        influencer: shortText(post.username, 80)
      });
    }

    if (post.food_place || post.food_feedback) {
      foods.push({
        place: shortText(post.food_place || 'Community food spot', 160),
        location: shortText(post.food_location || post.location || 'Central Area', 180),
        price: shortText(post.food_price || 'Price not provided', 120),
        feedback: shortText(post.food_feedback || 'Shared by a community traveler.'),
        influencer: shortText(post.username, 80)
      });
    }

    if (post.must_visit_name) {
      spots.push({
        name: shortText(post.must_visit_name, 160),
        transport: shortText(post.must_visit_transport || 'Local transport', 160),
        influencer: shortText(post.username, 80),
        description: shortText(post.description || '')
      });
    } else if (post.location && !post.location.startsWith('📍 Coordinates:')) {
      spots.push({
        name: post.location.replace(/^📍\s*/, ''),
        transport: post.transport_type || 'Local transport',
        influencer: post.username,
        description: post.description || ''
      });
    }
  });

  return {
    matchedCount: matchedPosts.length,
    influencers: Array.from(influencers),
    stays,
    transports,
    routes,
    foods,
    spots
  };
}

// Call Groq API with System Prompt and strict JSON schema
async function callGroqAPI(apiKey, promptPayload) {
  const deadline = Date.now() + 45000;
  const systemPrompt = `# ROLE
You are an AI Travel Planner for "Bro Said He Knows A Spot" (a platform for verified travel recommendations).
Your job is to turn matching platform posts into a useful travel plan and clearly label generated recommendations as unverified.

# GUIDELINES:
- If platform signals are provided: prioritize those exact community posts and label the matching source accurately.
- Do not claim live web searches, government sources, current prices, or verification; this service has no live source retrieval.
- When a fact is uncertain, say so. Do not present generated recommendations or prices as verified.
- For every stay, activity, spot and food item include a "nearest_location" string written in words (e.g. "Near Hawa Mahal, 5 minutes from City Palace"). Never return map links or bare coordinates.
- Use ONLY these source values: "verified_professional_post" (only for an exact named stay/spot/food item in a matched verified creator post), "community_post" (only for an exact named item in a matched community post), "ai_generated_unverified" (everything else).
- For platform-backed items, copy the exact matched item's name and its username from the supplied signals. Do not infer or invent a post attribution. Leave "influencer" empty for all other items.
- Always return clean, parseable JSON matching the schema below.

# JSON SCHEMA REQUIRED:
{
  "destination": "Name of destination",
  "has_platform_post": true or false,
  "influencer_names": ["username1"],
  "snapshot": "2-3 sentences on vibe, ideal season, and recommended trip length.",
  "getting_there": "Detailed flight/train/road options with nearest airport/station, travel times, and estimated costs.",
  "stay_options": [
    {
      "tier": "budget",
      "name": "Specific real hotel/hostel name",
      "area": "Neighborhood name",
      "price_per_night": "e.g. ₹800 - ₹1,500 / $15 - $25",
      "note": "Description and why stay here",
      "source": "verified_professional_post" or "community_post" or "ai_generated_unverified",
      "verified": true or false,
      "influencer": "exact matched platform username, or empty string"
    },
    {
      "tier": "mid",
      "name": "Specific real hotel name",
      "area": "Neighborhood name",
      "price_per_night": "e.g. ₹3,000 - ₹5,500 / $45 - $75",
      "note": "Description",
      "source": "verified_professional_post" or "community_post" or "ai_generated_unverified",
      "verified": true or false,
      "influencer": "exact matched platform username, or empty string"
    },
    {
      "tier": "luxury",
      "name": "Specific real luxury stay name",
      "area": "Neighborhood name",
      "price_per_night": "e.g. ₹9,000+ / $150+",
      "note": "Description",
      "source": "verified_professional_post" or "community_post" or "ai_generated_unverified",
      "verified": true or false,
      "influencer": "exact matched platform username, or empty string"
    }
  ],
  "itinerary": [
    {
      "day": 1,
      "title": "Theme of Day (e.g. Heritage & Old City Trails)",
      "activities": [
        {
          "time": "Morning (09:00 AM)",
          "title": "Spot or Activity Name",
          "source": "verified_professional_post" or "community_post" or "ai_generated_unverified",
          "influencer": "exact matched platform username, or empty string",
          "transport": "e.g. Metro / Auto Rickshaw (₹150)",
          "cost": "e.g. ₹200 entry",
          "note": "Tips and details"
        },
        {
          "time": "Afternoon (01:30 PM)",
          "title": "Lunch & Exploration",
          "source": "verified_professional_post" or "community_post" or "ai_generated_unverified",
          "transport": "Walkable / 10 min cab",
          "cost": "e.g. ₹600",
          "note": "Recommended dish or activity"
        },
        {
          "time": "Evening (05:30 PM)",
          "title": "Sunset View & Local Bazaar",
          "source": "verified_professional_post" or "community_post" or "ai_generated_unverified",
          "transport": "Local transport",
          "cost": "Free entry",
          "note": "Key highlights"
        }
      ]
    }
  ],
  "spots": [
    {
      "name": "Spot Name",
      "source": "verified_professional_post" or "community_post" or "ai_generated_unverified",
      "influencer": "exact matched platform username, or empty string",
      "note": "Highlight description and best time to visit"
    }
  ],
  "food": [
    {
      "name": "Dish or Famous Restaurant Name",
      "source": "verified_professional_post" or "community_post" or "ai_generated_unverified",
      "influencer": "exact matched platform username, or empty string",
      "note": "Must-try specialties, price range, and location"
    }
  ],
  "local_transport": "Comprehensive guide on how to get around (ride apps, autos, bike rentals, metro, pricing).",
  "budget_estimate": {
    "budget": "e.g. ₹2,000 - ₹3,000 / $30 - $45 per day",
    "mid": "e.g. ₹5,000 - ₹8,000 / $70 - $110 per day",
    "luxury": "e.g. ₹15,000+ / $200+ per day",
    "total_estimated": "Calculated total for the requested duration"
  },
  "tips": [
    "Practical tip 1: safety, booking ahead, local etiquette",
    "Practical tip 2: dress codes or permits needed",
    "Practical tip 3: peak crowd hours to avoid"
  ],
  "has_verified_pro_post": true or false,
  "pro_influencer_names": ["username1"],
  "location_format_notice": "Brief note that all locations are described in words, not map links",
  "sources_summary": "One sentence describing where these recommendations came from",
  "sources_used": ["verified_professional_post" or "community_post" or "ai_generated_unverified"]
}`;

  const userMessage = JSON.stringify(promptPayload, null, 2);

  // Groq retires and adds models regularly. Discover what the current key can
  // actually use instead of relying on hard-coded IDs that may be gone.
  const preferredModels = ['qwen/qwen3.8-27b', 'openai/gpt-oss-20b', 'openai/gpt-oss-120b', 'allam-2-7b'];
  let modelsToTry = preferredModels;
  try {
    const modelsResponse = await fetch('https://api.groq.com/openai/v1/models', {
      headers: { 'Authorization': `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(Math.min(8000, Math.max(1, deadline - Date.now())))
    });
    if (modelsResponse.ok) {
      const payload = await modelsResponse.json();
      const available = (payload.data || []).map(m => m.id).filter(id =>
        !/whisper|tts|playai|guard|transcri/i.test(id));
      const preferred = preferredModels.filter(id => available.includes(id));
      modelsToTry = [...preferred, ...available.filter(id => !preferred.includes(id))].slice(0, 5);
      if (modelsToTry.length === 0) modelsToTry = preferredModels;
    }
  } catch (err) {
    console.warn('Could not discover Groq models, using known model list:', err.message);
  }

  const errors = [];
  for (const model of modelsToTry) {
    if (Date.now() >= deadline) throw new Error('The planner request exceeded its time limit. Please try again.');
    // Some models reject response_format; retry the same model without it.
    for (const withJsonMode of [true, false]) {
      try {
        const remainingMs = deadline - Date.now();
        if (remainingMs <= 0) throw new Error('The planner request exceeded its time limit. Please try again.');
        const body = {
          model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: `Create the travel plan for this input:\n${userMessage}` }
          ],
          temperature: 0.3,
          max_tokens: Math.min(12000, 3100 + promptPayload.user_preferences.trip_duration_days * 500)
        };
        if (withJsonMode) body.response_format = { type: 'json_object' };

        const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(Math.min(25000, remainingMs))
        });

        if (!response.ok) {
          const errorText = await response.text();
          if (response.status === 429) {
            const error = new Error('Groq is temporarily rate limiting planner requests.');
            error.stopTrying = true;
            throw error;
          }
          throw new Error(`Groq API error (${response.status}): ${errorText}`);
        }

        const data = await response.json();
        const contentStr = data.choices && data.choices[0] && data.choices[0].message
          ? data.choices[0].message.content : '';
        if (!contentStr) throw new Error('Groq returned an empty response');
        return JSON.parse(contentStr);
      } catch (err) {
        if (err.stopTrying) throw err;
        errors.push(`${model}${withJsonMode ? '' : ' (json mode off)'}: ${err.message}`);
        if (/response_format|json_object|json_schema/i.test(err.message) && withJsonMode) continue;
        break;
      }
    }
  }

  throw new Error(`All Groq models failed. ${errors.join(' | ')}`);
}

// Master Generator: Combines DB scanning + Groq AI
async function generateTravelPlan(params, db) {
  const {
    destination = '',
    days = 3,
    budget = '',
    budgetTier = 'mid',
    travelStyle = 'balanced',
    groupSize = 'solo',
    interests = '',
    groqApiKey = ''
  } = params;

  if (typeof destination !== 'string' || !destination.trim()) {
    throw new Error('Destination name is required.');
  }
  if (destination.length > 120) throw new Error('Destination name is too long.');

  // 1. Search DB for matching posts
  const matchedPosts = searchPlatformPosts(destination, db).sort((a,b) => Number(!!b.is_verified_pro) - Number(!!a.is_verified_pro)).slice(0, 20);
  const influencerSignals = extractInfluencerSignals(matchedPosts);
  const hasPlatformPost = !!(influencerSignals && influencerSignals.matchedCount > 0);

  // 2. Determine Groq API Key
  const activeGroqKey = (groqApiKey || process.env.GROQ_API_KEY || '').trim();
  if (!activeGroqKey) {
    throw new Error('AI planner key is not configured. Add a Groq API key to generate a live itinerary — the planner does not return pre-written plans.');
  }

  // 3. Generate the plan with Groq. Failures are surfaced instead of being replaced
  //    by a generic itinerary that would look like real travel research.
  const promptPayload = {
    destination_name: destination,
    influencer_post: hasPlatformPost ? {
      status: "PLATFORM_POSTS_FOUND",
      matched_posts_count: influencerSignals.matchedCount,
      influencers: influencerSignals.influencers,
      concrete_signals: {
        stays: influencerSignals.stays,
        transports: influencerSignals.transports,
        routes: influencerSignals.routes,
        foods: influencerSignals.foods,
        spots: influencerSignals.spots
      },
      instruction: "Prioritize matching platform posts and label every other recommendation ai_generated_unverified."
    } : {
      status: "NO_POST_ON_PLATFORM",
      instruction: "No matching platform post exists. All recommendations must be labeled ai_generated_unverified; do not claim live source research."
    },
    user_preferences: {
      trip_duration_days: parseInt(days) || 3,
      budget_tier: budgetTier,
      budget_amount: budget,
      group_size: groupSize,
      travel_style: travelStyle,
      interests: shortText(interests || "food, sightseeing, culture, relaxation", 500)
    }
  };

  let groqResult;
  try {
    groqResult = await callGroqAPI(activeGroqKey, promptPayload);
  } catch (err) {
    throw new Error(`AI planner request failed: ${err.message}`);
  }

  const isRecord = item => item && typeof item === 'object' && !Array.isArray(item);
  if (!isRecord(groqResult) || typeof groqResult.destination !== 'string' ||
      !groqResult.destination.trim() || !Array.isArray(groqResult.itinerary) ||
      groqResult.itinerary.length !== Number(days) ||
      groqResult.itinerary.some(d => !isRecord(d) || !Array.isArray(d.activities) || !d.activities.some(a => isRecord(a) && typeof a.title === 'string' && a.title.trim()))) {
    throw new Error('AI planner returned an unusable response. Please try again.');
  }

  // Normalize the AI output to the shape the planner UI renders.
  for (const key of ['stay_options','spots','food']) {
    groqResult[key] = Array.isArray(groqResult[key]) ? groqResult[key].filter(isRecord) : [];
  }
  groqResult.itinerary.forEach((day,index) => {
    day.day = index + 1;
    day.activities = day.activities.filter(isRecord);
  });
  groqResult.tips = Array.isArray(groqResult.tips) ? groqResult.tips.filter(t => typeof t === 'string') : [];
  const proPosts = matchedPosts.filter(p => p.is_verified_pro);
  const proNames = Array.from(new Set(proPosts.map(p => p.username).filter(Boolean)));
  const communityNames = Array.from(new Set(matchedPosts.map(p => p.username).filter(Boolean)));
  const platformNames = new Set();
  const platformProNames = new Set();
  const usedSources = new Set();

  groqResult.location_format_notice = groqResult.location_format_notice ||
    'All nearest locations and transit routes are described in words (text), not map links or raw coordinates.';

  const normalizedName = value => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const exactSignalMatch = (item, kind, author) => {
    if (!influencerSignals) return false;
    const candidate = normalizedName(item.name || item.title);
    if (!candidate) return false;
    if (kind === 'stay') return influencerSignals.stays.some(signal => signal.influencer === author && normalizedName(signal.name) === candidate);
    if (kind === 'food') return influencerSignals.foods.some(signal => signal.influencer === author && normalizedName(signal.place) === candidate);
    if (kind === 'spot') return influencerSignals.spots.some(signal => signal.influencer === author && normalizedName(signal.name) === candidate);
    if (kind === 'activity') {
      return influencerSignals.spots.some(signal => signal.influencer === author && normalizedName(signal.name) === candidate) ||
        influencerSignals.routes.some(signal => signal.influencer === author && normalizedName(signal.description) === candidate);
    }
    return false;
  };
  const normalizeSource = (source, item, kind) => {
    const matchedName = typeof item?.influencer === 'string' ? item.influencer.replace(/^@/, '') : '';
    const supportedSource = ['influencer_post', 'platform_post', 'verified_professional_post', 'community_post'].includes(source);
    if (!supportedSource || !matchedName || !exactSignalMatch(item, kind, matchedName)) return 'ai_generated_unverified';
    if (proNames.includes(matchedName)) return 'verified_professional_post';
    if (communityNames.includes(matchedName)) return 'community_post';
    return 'ai_generated_unverified';
  };
  const addNearestLocation = (item, fallback, kind) => {
    if (!item || typeof item !== 'object') return item;
    if (!item.nearest_location) {
      item.nearest_location = item.area || fallback || 'Located in the central landmark area (word form)';
    }
    item.source = normalizeSource(item.source, item, kind);
    item.verified = item.source === 'verified_professional_post';
    if (item.source === 'ai_generated_unverified') item.influencer = '';
    if (item.influencer) item.influencer = String(item.influencer).replace(/^@/, '');
    if (item.source !== 'ai_generated_unverified') {
      platformNames.add(item.influencer);
      usedSources.add(item.source);
      if (item.source === 'verified_professional_post') platformProNames.add(item.influencer);
    } else {
      usedSources.add(item.source);
    }
    return item;
  };

  ['stay_options', 'itinerary', 'spots', 'food'].forEach(key => {
    if (!Array.isArray(groqResult[key])) return;
    groqResult[key].forEach(item => {
      if (key === 'itinerary') {
        if (Array.isArray(item.activities)) {
          item.activities.forEach(act => addNearestLocation(act, 'Location unavailable', 'activity'));
        }
      } else {
        addNearestLocation(item, 'Location unavailable', key === 'stay_options' ? 'stay' : key === 'spots' ? 'spot' : 'food');
      }
    });
  });

  groqResult.has_platform_post = platformNames.size > 0;
  groqResult.influencer_names = Array.from(platformNames);
  groqResult.has_verified_pro_post = platformProNames.size > 0;
  groqResult.pro_influencer_names = Array.from(platformProNames);
  groqResult.sources_used = Array.from(usedSources);
  if (groqResult.sources_used.length === 0) groqResult.sources_used = ['ai_generated_unverified'];
  groqResult.sources_summary = platformNames.size
    ? `Recommendations match platform posts from ${Array.from(platformNames, name => `@${name}`).join(', ')}. Other recommendations are AI-generated and unverified.`
    : hasPlatformPost
      ? 'Matching platform posts were available, but generated recommendations could not be linked to an exact item. Recommendations are marked AI-generated and unverified.'
      : 'No matching platform posts were found. Recommendations are AI-generated and unverified; live sources were not fetched.';
  return groqResult;
}

module.exports = {
  generateTravelPlan,
  saveGroqKey,
  getGroqKeyStatus,
  searchPlatformPosts
};
