// The companions (bundled illustrations) and the emoji a habit can wear.
// Each companion has a personality: the kind of support it offers and the voice its messages use.
// Companions never die, starve, get ill or blame the user; they only react.
export const PETS = [
  {
    kind: 'bunny', label: 'Bunny', src: '/assets/pets/bunny.png',
    personality: 'wellness', focus: 'healthy routines', voice: 'bright and nurturing'
  },
  {
    kind: 'cat', label: 'Kitty', src: '/assets/pets/cat.png',
    personality: 'mindfulness', focus: 'mindfulness and self-care', voice: 'soft and unhurried'
  },
  {
    kind: 'dog', label: 'Puppy', src: '/assets/pets/dog.png',
    personality: 'movement', focus: 'movement and celebration', voice: 'playful and excited'
  },
  {
    kind: 'panda', label: 'Panda', src: '/assets/pets/panda.png',
    personality: 'encouragement', focus: 'calm encouragement', voice: 'gentle and steady'
  },
  {
    kind: 'penguin', label: 'Penguin', src: '/assets/pets/penguin.png',
    personality: 'focus', focus: 'focus and learning', voice: 'curious and clear'
  },
  {
    kind: 'shiba', label: 'Shiba', src: '/assets/pets/shiba.png',
    personality: 'accountability', focus: 'structured accountability', voice: 'organised and direct'
  }
];

export const PERSONALITIES = PETS.map((pet) => pet.personality);

export const PET_KINDS = new Set(PETS.map((pet) => pet.kind));

// Each habit category brings a buddy. The buddy is created with the first habit in that category, so nobody
// chooses one. Change this table to move a category to another buddy.
export const CATEGORY_BUDDY = {
  general: 'cat',
  health: 'dog',
  fitness: 'bunny',
  mind: 'panda',
  learning: 'shiba',
  home: 'penguin',
  money: 'cat',
  social: 'dog',
  digital: 'bunny'
};

export function buddyKindFor(category) {
  return CATEGORY_BUDDY[category] ?? 'cat';
}

export const EMOJIS = [
  '💧', '📖', '🏃', '🧘', '🥗', '🍎', '😴', '✍️', '🎨', '🎸',
  '💻', '🧹', '🌱', '☀️', '🚶', '🏋️', '🧠', '🙏', '📚', '🦷',
  '💊', '🛏️', '🚴', '🏊', '🎧', '📝', '💪', '🍵', '🌿', '❤️', '🐾', '🧺'
];

export const EMOJI_SET = new Set(EMOJIS);
