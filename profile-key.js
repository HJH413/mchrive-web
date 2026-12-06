export const pointer='mchrive-profile-id';
export const generation=localStorage.getItem(pointer) || '';
export function profileName(base,id=generation){return id?base+'-'+id:base;}
