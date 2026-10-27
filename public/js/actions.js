// Buttons declare what they do with data-action="name"; one click listener (main.js)
// looks the name up here. Views register their own actions when their module loads.
export const actions = Object.create(null);

export function registerActions(map) {
  Object.assign(actions, map);
}
