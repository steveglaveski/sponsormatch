import { AUSTRALIAN_STATES, type AustralianState } from "../../src/lib/constants";

export interface SearchCentre {
  state: AustralianState;
  name: string;
  latitude: number;
  longitude: number;
}

export interface SportQuery {
  sport: string;
  keyword: string;
}

/**
 * Population centres used to discover clubs. Nearby Search is capped at 50km
 * and about 60 results, so each capital is split into a few centres rather
 * than one search for the whole state.
 */
export const SEARCH_CENTRES: SearchCentre[] = [
  { state: "VIC", name: "Melbourne", latitude: -37.8136, longitude: 144.9631 },
  { state: "VIC", name: "Box Hill", latitude: -37.8192, longitude: 145.1218 },
  { state: "VIC", name: "Footscray", latitude: -37.7994, longitude: 144.8998 },
  { state: "VIC", name: "Moorabbin", latitude: -37.9344, longitude: 145.0566 },
  { state: "VIC", name: "Preston", latitude: -37.742, longitude: 145.001 },
  { state: "VIC", name: "Geelong", latitude: -38.1499, longitude: 144.3617 },
  { state: "VIC", name: "Ballarat", latitude: -37.5622, longitude: 143.8503 },
  { state: "VIC", name: "Bendigo", latitude: -36.757, longitude: 144.2794 },
  { state: "VIC", name: "Shepparton", latitude: -36.3833, longitude: 145.4 },
  { state: "VIC", name: "Warrnambool", latitude: -38.3818, longitude: 142.488 },

  { state: "NSW", name: "Sydney", latitude: -33.8688, longitude: 151.2093 },
  { state: "NSW", name: "Parramatta", latitude: -33.815, longitude: 151.0011 },
  { state: "NSW", name: "Liverpool", latitude: -33.92, longitude: 150.923 },
  { state: "NSW", name: "Chatswood", latitude: -33.7969, longitude: 151.183 },
  { state: "NSW", name: "Penrith", latitude: -33.7507, longitude: 150.694 },
  { state: "NSW", name: "Wollongong", latitude: -34.4278, longitude: 150.8931 },
  { state: "NSW", name: "Newcastle", latitude: -32.9283, longitude: 151.7817 },
  { state: "NSW", name: "Gosford", latitude: -33.4267, longitude: 151.3422 },
  { state: "NSW", name: "Wagga Wagga", latitude: -35.1082, longitude: 147.3598 },
  { state: "NSW", name: "Coffs Harbour", latitude: -30.2963, longitude: 153.1135 },
  { state: "NSW", name: "Tamworth", latitude: -31.0927, longitude: 150.932 },
  { state: "NSW", name: "Albury", latitude: -36.0737, longitude: 146.9135 },

  { state: "QLD", name: "Brisbane", latitude: -27.4698, longitude: 153.0251 },
  { state: "QLD", name: "Logan", latitude: -27.6394, longitude: 153.1094 },
  { state: "QLD", name: "Gold Coast", latitude: -28.0167, longitude: 153.4 },
  { state: "QLD", name: "Sunshine Coast", latitude: -26.655, longitude: 153.09 },
  { state: "QLD", name: "Ipswich", latitude: -27.6144, longitude: 152.7608 },
  { state: "QLD", name: "Toowoomba", latitude: -27.5598, longitude: 151.9507 },
  { state: "QLD", name: "Townsville", latitude: -19.259, longitude: 146.8169 },
  { state: "QLD", name: "Cairns", latitude: -16.9186, longitude: 145.7781 },
  { state: "QLD", name: "Mackay", latitude: -21.1411, longitude: 149.1861 },
  { state: "QLD", name: "Rockhampton", latitude: -23.3791, longitude: 150.51 },

  { state: "WA", name: "Perth", latitude: -31.9523, longitude: 115.8613 },
  { state: "WA", name: "Fremantle", latitude: -32.0569, longitude: 115.7439 },
  { state: "WA", name: "Joondalup", latitude: -31.745, longitude: 115.766 },
  { state: "WA", name: "Mandurah", latitude: -32.5269, longitude: 115.7217 },
  { state: "WA", name: "Bunbury", latitude: -33.3271, longitude: 115.6414 },
  { state: "WA", name: "Geraldton", latitude: -28.7786, longitude: 114.6146 },

  { state: "SA", name: "Adelaide", latitude: -34.9285, longitude: 138.6007 },
  { state: "SA", name: "Glenelg", latitude: -34.9808, longitude: 138.516 },
  { state: "SA", name: "Elizabeth", latitude: -34.718, longitude: 138.671 },
  { state: "SA", name: "Mount Gambier", latitude: -37.8284, longitude: 140.7804 },

  { state: "TAS", name: "Hobart", latitude: -42.8821, longitude: 147.3272 },
  { state: "TAS", name: "Launceston", latitude: -41.4332, longitude: 147.1441 },
  { state: "TAS", name: "Devonport", latitude: -41.1789, longitude: 146.3515 },

  { state: "NT", name: "Darwin", latitude: -12.4634, longitude: 130.8456 },
  { state: "NT", name: "Alice Springs", latitude: -23.698, longitude: 133.8807 },

  { state: "ACT", name: "Canberra", latitude: -35.2809, longitude: 149.13 },
];

/** One Nearby Search keyword per major Australian sport. Football covers AFL and soccer. */
export const SPORT_QUERIES: SportQuery[] = [
  { sport: "Football", keyword: "AFL club" },
  { sport: "Football", keyword: "soccer club" },
  { sport: "Rugby League", keyword: "rugby league club" },
  { sport: "Rugby Union", keyword: "rugby union club" },
  { sport: "Cricket", keyword: "cricket club" },
  { sport: "Netball", keyword: "netball club" },
  { sport: "Tennis", keyword: "tennis club" },
  { sport: "Basketball", keyword: "basketball club" },
  { sport: "Hockey", keyword: "hockey club" },
  { sport: "Swimming", keyword: "swimming club" },
  { sport: "Surf", keyword: "surf life saving club" },
  { sport: "Golf", keyword: "golf club" },
];

export function cellKey(centre: SearchCentre, keyword: string): string {
  return `${centre.state}|${centre.name}|${keyword}`;
}

export function centresFor(states: AustralianState[] | null): SearchCentre[] {
  if (!states?.length) return SEARCH_CENTRES;
  const want = new Set(states);
  return SEARCH_CENTRES.filter((centre) => want.has(centre.state));
}

export function queriesFor(sports: string[] | null): SportQuery[] {
  if (!sports?.length) return SPORT_QUERIES;
  const want = new Set(sports);
  return SPORT_QUERIES.filter((query) => want.has(query.sport));
}

export function discoveryRequestCount(options: {
  states: AustralianState[] | null;
  sports: string[] | null;
  pages: number;
}): number {
  return centresFor(options.states).length * queriesFor(options.sports).length * options.pages;
}

export function everyStateHasACentre(): boolean {
  return AUSTRALIAN_STATES.every((state) => SEARCH_CENTRES.some((centre) => centre.state === state));
}
