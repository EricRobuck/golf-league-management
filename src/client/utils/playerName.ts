type NamedPlayer = { firstName: string; lastName: string };

export function playerLabel(player: NamedPlayer) {
  return `${player.lastName}, ${player.firstName}`;
}

// Deleted golfers who'd already played stay in the player list so past rounds
// can still show them; anywhere listing the current roster filters them out.
export function isActivePlayer(player: { deletedAt?: string | null }) {
  return !player.deletedAt;
}

export function compareByLastName(a: NamedPlayer, b: NamedPlayer) {
  const lastNameCompare = a.lastName.localeCompare(b.lastName);
  if (lastNameCompare !== 0) return lastNameCompare;
  return a.firstName.localeCompare(b.firstName);
}
