import {isFoxaChristmasSeason} from "./foxaBranding.js";

if(isFoxaChristmasSeason()){
 const favicon=document.querySelector('link[rel="icon"]');
 const touchIcon=document.querySelector('link[rel="apple-touch-icon"]');
 const christmasIcon=new URL("apple-touch-icon-christmas.png",touchIcon.href);
 favicon.type="image/png";
 favicon.href=christmasIcon.href;
 touchIcon.href=christmasIcon.href;
}
