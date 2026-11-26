import React from "react";

export default function NavigateToAddress({address, city}) {
 const street = address?.trim();
 if (!street) return null;

 const locality = city?.trim();
 const hasLocality = locality && street.toLocaleLowerCase("cs").includes(locality.toLocaleLowerCase("cs"));
 const destination = locality && !hasLocality ? street + ", " + locality : street;
 const url = new URL("https://www.google.com/maps/dir/");
 url.search = new URLSearchParams({api: "1", destination}).toString();

 return <a className="navigate-address" href={url.href} target="_blank" rel="noopener noreferrer" aria-label={"Navigovat na adresu " + destination}>
  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="m21 3-6.3 18-3.9-7.8L3 9.3 21 3Z"/></svg>
  Navigovat
 </a>;
}
