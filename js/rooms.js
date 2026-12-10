// Cooling of each Beds24 room type (roomId), read on the hostel's room pages (owner 10/12): a guest who changes
// room on an extension must see that the new room has only a fan. Bird Nest (460596): fan only (owner 10/12).
export const COOLING = {
  '460595': 'fan', // Tree House
  '353329': 'fan', // Flying Boat
  '460596': 'fan', // Bird Nest
  '353054': 'ac',  // Familly Rabbit Cave
  '460594': 'ac',  // Twin Room
  '353950': 'ac',  // Single Room
  '460592': 'ac',  // Bola Bola
  '460593': 'ac',  // Pillow Room
  '353328': 'ac',  // Gd Ma Female Dorm
  '353330': 'ac',  // Double inside building (Passion, Bamboo 1)
  '460597': 'ac',  // White House (Bamboo 2, Rabbit Dream)
};
/** 'fan' | 'ac' | '' (unknown) */
export const cooling = roomId => COOLING[String(roomId || '')] || '';
