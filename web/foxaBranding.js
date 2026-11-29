export function isFoxaChristmasSeason(today=new Date()){
 // Advent starts on the first Sunday on or after November 27.
 const adventStart=new Date(today.getFullYear(),10,27);
 adventStart.setDate(27+(7-adventStart.getDay())%7);
 return today>=adventStart||(today.getMonth()===0&&today.getDate()<=6);
}
