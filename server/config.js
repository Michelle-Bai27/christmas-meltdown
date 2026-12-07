'use strict';

// Optional local .env file (copy .env.example). Existing environment
// variables always win, and on Render there is no .env file at all.
if (typeof process.loadEnvFile === 'function') {
  try {
    process.loadEnvFile(require('node:path').join(__dirname, '..', '.env'));
  } catch (_) {
    /* no .env file: use the real environment */
  }
}

/**
 * Central balance configuration.
 * Every rule value used by the resolution engine lives here so it can be
 * tuned without touching game logic. Values below follow the specification.
 */
const config = {
  game: {
    actionsPerNight: 2,
    startingSnow: 50,
    startingEnergy: 50,
    maxSnow: 50,
    maxEnergy: 50,
    teamOrder: ['X', 'Y', 'W', 'Z'],
    teams: [
      { id: 'X', name: 'Team X', color: '#e2544a', accent: '#ffb3a7', emoji: '🎄' },
      { id: 'Y', name: 'Team Y', color: '#2f8f5b', accent: '#9fe3b8', emoji: '🔔' },
      { id: 'W', name: 'Team W', color: '#3d82c4', accent: '#a9d7ff', emoji: '❄️' },
      { id: 'Z', name: 'Team Z', color: '#8a5bb8', accent: '#d9c2f5', emoji: '⭐' }
    ]
  },

  actions: {
    collect: {
      amounts: [5, 10, 15, 20],
      energyPerSnow: 1
    },
    umbrella: {
      snowCost: 15,
      energyCost: 8,
      // Reductions applied to weather effects (umbrella is permanent).
      protection: {
        sunnySnowLossReduction: 10, // 13 -> 3
        windEnergyLossReduction: 5  // 20 -> 15
      }
    },
    igloo: {
      snowCost: 25,
      energyCost: 12,
      protection: {
        sunnySnowLossReduction: 5,  // 13 -> 8
        windEnergyLossReduction: 15 // 20 -> 5
      }
    },
    steal: {
      energyCost: 5,
      minAmount: 5,
      maxAmount: 20,
      maxTargetFraction: 0.5,
      // A team may not steal from the same target on consecutive nights.
      repeatTargetCooldownNights: 1
    },
    rest: {
      energyGain: 15
    }
  },

  weather: {
    // Percentage weights, normalised when a night is resolved.
    probabilities: {
      sunny: 25,
      snowstorm: 25,
      wind: 25,
      freezing: 25
    },
    types: {
      sunny: {
        label: 'Sunny Day',
        icon: '☀️',
        blurb: 'A harsh winter sun beats down on the snowmen.',
        snowLoss: 13
      },
      snowstorm: {
        label: 'Snowstorm',
        icon: '❄️',
        blurb: 'A fresh blizzard blankets every snowman in new snow.',
        snowGain: 10
      },
      wind: {
        label: 'Strong Winds',
        icon: '🌬️',
        blurb: 'Bitter gales tear at the energy of every snowman.',
        energyLoss: 20
      },
      freezing: {
        label: 'Freezing Night',
        icon: '🧊',
        blurb: 'A still, freezing night. Nothing extra is gained or lost.',
        snowLoss: 0,
        energyLoss: 0
      }
    }
  },

  /**
   * Ordinary nightly melting, based on energy after actions and before weather.
   * Bands are checked from highest minEnergy downwards.
   */
  melting: {
    statuses: ['Stable', 'Melting Faster', 'Melting Quickly', 'Critical'],
    bands: [
      { minEnergy: 35, loss: 2, status: 'Stable' },
      { minEnergy: 20, loss: 4, status: 'Melting Faster' },
      { minEnergy: 10, loss: 6, status: 'Melting Quickly' },
      { minEnergy: 1, loss: 9, status: 'Critical' },
      { minEnergy: 0, loss: 12, status: 'Critical' }
    ]
  },

  cooperation: {
    snowCost: 15,
    energyCost: 8,
    durationNights: 3,
    protection: {
      sunnySnowLossReduction: 5,  // 13 -> 8
      windEnergyLossReduction: 10 // 20 -> 10
    }
  },

  theft: {
    penaltyMultiplier: 2
  },

  decorations: {
    allowed: ['carrot', 'sticks', 'buttons', 'scarf', 'hat', 'lights'],
    labels: {
      carrot: 'Carrot nose',
      sticks: 'Stick arms',
      buttons: 'Coal buttons',
      scarf: 'Red scarf',
      hat: 'Top hat',
      lights: 'Fairy lights'
    },
    // Default placement for a newly added copy, in the snowman's 320x380
    // SVG coordinate space. Players can drag the copy anywhere afterwards.
    anchors: {
      carrot: { x: 160, y: 149 },
      sticks: { x: 160, y: 190 },
      buttons: { x: 160, y: 252 },
      scarf: { x: 160, y: 185 },
      hat: { x: 160, y: 76 },
      lights: { x: 160, y: 330 }
    },
    maxItems: 500
  },

  session: {
    cookieName: 'meltdown_session',
    maxAgeDays: 30
  },

  server: {
    hostPassword: process.env.HOST_PASSWORD || 'snowman',
    port: Number(process.env.PORT) || 3000,
    // Bind to all interfaces so other devices on the LAN can connect.
    // Set BIND_HOST=127.0.0.1 to restrict the server to this machine.
    bindHost: process.env.BIND_HOST || '0.0.0.0',
    publicUrl:
      process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || null,
    // When set, the game stores state in Postgres instead of SQLite.
    databaseUrl: process.env.DATABASE_URL || null,
    dbPath: process.env.DB_PATH || null,
    eventFeedLimit: 80
  }
};

module.exports = config;
