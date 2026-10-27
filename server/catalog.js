// Games, activities and the option lists the UI and validation share.
// Each activity has a sensible default party size; hosts can change it.

const game = (id, name, short, color, activities) => ({
  id,
  name,
  short,
  color,
  activities: activities.map(([activity, size]) => ({ name: activity, size })),
});

export const GAMES = [
  game('halo-infinite', 'Halo Infinite', 'HI', '#2f7d5b', [['Ranked Arena', 4], ['Quick Play', 4], ['Firefight', 4], ['Big Team Battle', 8], ['Campaign co-op', 4], ['Custom games', 8]]),
  game('call-of-duty', 'Call of Duty', 'CoD', '#5d6b2c', [['Warzone Quads', 4], ['Warzone Trios', 3], ['Ranked Play', 4], ['Multiplayer', 6], ['Zombies', 4]]),
  game('fortnite', 'Fortnite', 'FN', '#2f7fd6', [['Squads', 4], ['Zero Build Squads', 4], ['Duos', 2], ['Reload', 4], ['LEGO Fortnite', 8], ['Creative', 4]]),
  game('destiny-2', 'Destiny 2', 'D2', '#4d6b8a', [['Raid', 6], ['Dungeon', 3], ['Trials of Osiris', 3], ['Nightfall', 3], ['Crucible', 6], ['Exotic mission', 3]]),
  game('apex-legends', 'Apex Legends', 'AL', '#c0392b', [['Trios', 3], ['Ranked', 3], ['Duos', 2], ['Mixtape', 3]]),
  game('rocket-league', 'Rocket League', 'RL', '#e67e22', [['Ranked 2v2', 2], ['Ranked 3v3', 3], ['Casual', 3], ['Tournaments', 3], ['Private match', 8]]),
  game('minecraft', 'Minecraft', 'MC', '#5a9e3a', [['Survival world', 6], ['Realms', 10], ['Building project', 4], ['Minigame servers', 4], ['Hardcore', 4]]),
  game('sea-of-thieves', 'Sea of Thieves', 'SoT', '#1d8a8a', [['Galleon crew', 4], ['Brigantine crew', 3], ['Sloop crew', 2], ['Hourglass / PvP', 4], ['Tall Tales', 4], ['Safer Seas', 4]]),
  game('gta-online', 'GTA Online', 'GTA', '#c9a227', [['Heist', 4], ['Business grind', 4], ['Races', 8], ['Contact missions', 4], ['Free roam', 6]]),
  game('battlefield-6', 'Battlefield 6', 'BF6', '#c96a1b', [['Conquest squad', 4], ['Breakthrough', 4], ['Battle royale', 4], ['Rush', 4], ['Portal', 4]]),
  game('helldivers-2', 'Helldivers 2', 'HD2', '#d4a800', [['Major Order', 4], ['Terminids', 4], ['Automatons', 4], ['Illuminate', 4], ['Super Helldive', 4], ['Sample farming', 4]]),
  game('elden-ring-nightreign', 'Elden Ring Nightreign', 'ERN', '#8a6d3b', [['Expedition', 3], ['Nightlord hunt', 3], ['Relic farming', 3], ['Duos', 2]]),
  game('diablo-iv', 'Diablo IV', 'D4', '#9b1c1c', [['Boss farming', 4], ['The Pit', 4], ['Helltide', 4], ['Leveling', 4], ['Season grind', 4]]),
  game('overwatch-2', 'Overwatch 2', 'OW', '#e8822a', [['Competitive', 5], ['Quick Play', 5], ['Stadium', 5], ['Arcade', 5]]),
  game('rainbow-six-siege', 'Rainbow Six Siege', 'R6', '#3d5a80', [['Ranked', 5], ['Quick Match', 5], ['Dual Front', 6], ['Unranked', 5]]),
  game('marvel-rivals', 'Marvel Rivals', 'MR', '#b5179e', [['Competitive', 6], ['Quick Match', 6], ['Arcade', 6]]),
  game('forza-horizon-5', 'Forza Horizon 5', 'FH5', '#e5427a', [['Convoy cruising', 6], ['Horizon Open', 6], ['Car meet', 6], ['Online races', 6]]),
  game('ea-fc', 'EA Sports FC', 'FC', '#18a058', [['Clubs', 11], ['Rush', 4], ['Co-op Seasons', 2]]),
  game('nba-2k', 'NBA 2K', '2K', '#c2410c', [['The Rec', 5], ['Pro-Am', 5], ['Park / Street', 3]]),
  game('fallout-76', 'Fallout 76', 'F76', '#3b82c4', [['Daily Ops', 4], ['Expeditions', 4], ['Raid', 4], ['Events', 4], ['Questing', 4]]),
  game('the-division-2', 'The Division 2', 'TD2', '#ea7317', [['Raid', 8], ['Countdown', 8], ['Legendary missions', 4], ['Dark Zone', 4], ['Summit', 4]]),
  game('deep-rock-galactic', 'Deep Rock Galactic', 'DRG', '#a16207', [['Haz 5 missions', 4], ['Deep Dive', 4], ['Elite Deep Dive', 4], ['Casual mining', 4]]),
  game('monster-hunter-wilds', 'Monster Hunter Wilds', 'MHW', '#7c5c3b', [['Hunts', 4], ['Tempered hunts', 4], ['Event quests', 4], ['Farming', 4]]),
  game('borderlands-4', 'Borderlands 4', 'BL4', '#c99700', [['Story co-op', 4], ['Boss farming', 4], ['Endgame', 4]]),
  game('arc-raiders', 'ARC Raiders', 'ARC', '#0e7490', [['Squad raid', 3], ['Duos', 2]]),
  game('gears-of-war', 'Gears of War', 'GoW', '#991b1b', [['Horde', 5], ['Versus', 5], ['Campaign co-op', 2]]),
  game('dead-by-daylight', 'Dead by Daylight', 'DbD', '#7f1d1d', [['Survive with Friends', 4], ['Custom game', 5]]),
  game('phasmophobia', 'Phasmophobia', 'PH', '#4b5563', [['Ghost hunting', 4], ['Nightmare / Insanity', 4], ['Challenge mode', 4]]),
  game('grounded-2', 'Grounded 2', 'G2', '#65a30d', [['Co-op survival', 4], ['Boss fights', 4]]),
  game('warframe', 'Warframe', 'WF', '#475569', [['Missions', 4], ['Steel Path', 4], ['Eidolon hunts', 4]]),
  game('counter-strike-2', 'Counter-Strike 2', 'CS2', '#d98a1e', [['Premier', 5], ['Competitive', 5], ['Wingman', 2], ['FACEIT', 5], ['Casual', 5]]),
  game('valorant', 'Valorant', 'VAL', '#ff4655', [['Competitive', 5], ['Unrated', 5], ['Premier', 5], ['Swiftplay', 5]]),
  game('league-of-legends', 'League of Legends', 'LoL', '#1f8bb5', [['Ranked Solo/Duo', 2], ['Ranked Flex', 5], ['Normal Draft', 5], ['ARAM', 5], ['Arena', 2], ['Clash', 5]]),
  game('dota-2', 'Dota 2', 'DOTA', '#b3332b', [['Ranked', 5], ['Unranked', 5], ['Turbo', 5], ['Battle Cup', 5]]),
  game('rust', 'Rust', 'RU', '#c4472c', [['Duo', 2], ['Trio', 3], ['Quad', 4], ['Big group', 8]]),
  game('path-of-exile-2', 'Path of Exile 2', 'PoE', '#9a6a2e', [['Mapping', 6], ['Boss kills', 6], ['Campaign', 2], ['Trials', 6]]),
  game('escape-from-tarkov', 'Escape from Tarkov', 'EFT', '#77783a', [['Raids', 5], ['Quests', 3], ['Labs', 5], ['Arena', 3]]),
  game('pubg', 'PUBG: Battlegrounds', 'PUBG', '#e09a12', [['Squads', 4], ['Duos', 2], ['Ranked', 4]]),
  game('deadlock', 'Deadlock', 'DL', '#8c6a43', [['Match', 6], ['Duo queue', 2]]),
  game('the-finals', 'The Finals', 'TF', '#d42a45', [['Ranked', 3], ['World Tour', 3], ['Quick Cash', 3], ['Power Shift', 5]]),
  game('world-of-warcraft', 'World of Warcraft', 'WoW', '#2a6cc0', [['Mythic+', 5], ['Raid', 10], ['Delves', 5], ['Arena 3v3', 3], ['Leveling', 5]]),
  game('final-fantasy-xiv', 'Final Fantasy XIV', 'XIV', '#5462c4', [['Dungeons', 4], ['Trials', 8], ['Savage raid', 8], ['Treasure maps', 8]]),
  game('lethal-company', 'Lethal Company', 'LC', '#c0392b', [['Moon runs', 4], ['Quota grind', 4]]),
  game('repo', 'R.E.P.O.', 'REPO', '#d9a21b', [['Extraction runs', 6]]),
  game('peak', 'PEAK', 'PK', '#3f9a54', [['Climb', 4]]),
  game('valheim', 'Valheim', 'VH', '#6b7a35', [['Co-op world', 4], ['Boss fights', 4], ['Building', 4]]),
  game('palworld', 'Palworld', 'PAL', '#2f9bd6', [['Co-op', 4], ['Raids', 4]]),
  game('other', 'Other game', '?', '#52525b', [['Anything', 4]]),
];

export const GAME_MAP = Object.fromEntries(GAMES.map((g) => [g.id, g]));

export const PLATFORMS = [
  ['pc', 'PC'],
  ['ps', 'PlayStation'],
  ['series', 'Xbox Series X|S'],
  ['one', 'Xbox One'],
  ['switch', 'Nintendo Switch'],
  ['mobile', 'Mobile'],
  ['cloud', 'Cloud gaming'],
];

export const REGIONS = [
  ['any', 'Any region'],
  ['na-east', 'NA East'],
  ['na-central', 'NA Central'],
  ['na-west', 'NA West'],
  ['sa', 'South America'],
  ['uk', 'UK & Ireland'],
  ['eu-west', 'EU West'],
  ['eu-central', 'EU Central'],
  ['eu-north', 'EU North'],
  ['eu-east', 'EU East'],
  ['me', 'Middle East'],
  ['africa', 'Africa'],
  ['asia', 'Asia'],
  ['oce', 'Oceania'],
];

export const LANGUAGES = [
  ['any', 'Any language'],
  ['en', 'English'],
  ['es', 'Español'],
  ['fr', 'Français'],
  ['de', 'Deutsch'],
  ['pt', 'Português'],
  ['it', 'Italiano'],
  ['nl', 'Nederlands'],
  ['pl', 'Polski'],
  ['tr', 'Türkçe'],
  ['ru', 'Русский'],
  ['ar', 'العربية'],
  ['ja', '日本語'],
  ['ko', '한국어'],
  ['zh', '中文'],
];

export const SKILLS = [
  ['any', 'Any skill'],
  ['new', 'New / learning'],
  ['casual', 'Casual'],
  ['experienced', 'Experienced'],
  ['pro', 'Sweaty / pro'],
];

export const TAGS = [
  'Chill', 'Competitive', 'Casual', 'Ranked', 'Achievements', 'Grinding', 'Teaching', 'Learning',
  'Completionist', 'Late night', 'No toxicity', 'Strategy', 'Funny', 'Roleplay', 'Speedrun', 'Beginner friendly',
];

// The third value is the icon the web app shows next to each commend.
export const COMMENDS = [
  ['teammate', 'Great teammate', 'users'],
  ['comms', 'Good comms', 'mic'],
  ['skilled', 'Skilled', 'target'],
  ['friendly', 'Friendly', 'smile'],
  ['leader', 'Good leader', 'compass'],
];

export const REPORT_REASONS = [
  ['harassment', 'Harassment or hate'],
  ['cheating', 'Cheating'],
  ['spam', 'Spam or scam'],
  ['griefing', 'Griefing or no-show'],
  ['underage', 'Underage in an 18+ group'],
  ['other', 'Something else'],
];

// Who may invite a player to their group.
export const INVITE_SETTINGS = [
  ['anyone', 'Anyone'],
  ['played', 'Only people I’ve played with'],
  ['off', 'Nobody'],
];

export const keys = (list) => list.map(([key]) => key);

export const CATALOG = {
  games: GAMES,
  platforms: PLATFORMS,
  regions: REGIONS,
  languages: LANGUAGES,
  skills: SKILLS,
  tags: TAGS,
  commends: COMMENDS,
  reportReasons: REPORT_REASONS,
  inviteSettings: INVITE_SETTINGS,
};
