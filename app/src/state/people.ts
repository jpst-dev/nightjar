/** The name shown for a person: the display name when there is one, else the login. */
export function shownName(u: { username: string; display_name?: string | null }): string {
  return u.display_name ? u.display_name : u.username;
}

/** URL of a profile image (`<serverUrl>/files/<name>`), or null when there is none. */
export function photoUrl(serverUrl: string, name: string | null | undefined): string | null {
  return name ? `${serverUrl}/files/${name}` : null;
}

/** Lower case, accents removed: for name matching. */
export function foldName(s: string): string {
  return s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}
