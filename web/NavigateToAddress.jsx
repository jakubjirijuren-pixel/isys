import React, {createContext, useContext} from "react";

export const navigationMaps = {
 google: {label: "Mapy Google", url: "https://www.google.com/maps/dir/", parameter: "destination"},
 mapy: {label: "Mapy.com", url: "https://mapy.com/fnc/v1/search", parameter: "query"},
 apple: {label: "Mapy Apple", url: "https://maps.apple.com/directions", parameter: "destination"},
 waze: {label: "Waze", url: "https://waze.com/ul?navigate=yes&utm_source=foxa", parameter: "q"},
};

export const defaultNavigationMap = "google";
export const NavigationMapsContext = createContext(defaultNavigationMap);

export default function NavigateToAddress({address, city}) {
 const provider = navigationMaps[useContext(NavigationMapsContext)];
 const street = address?.trim();
 if (!street) return null;

 const locality = city?.trim();
 const hasLocality = locality && street.toLocaleLowerCase("cs").includes(locality.toLocaleLowerCase("cs"));
 const destination = locality && !hasLocality ? street + ", " + locality : street;
 const url = new URL(provider.url);
 if (provider === navigationMaps.google) url.searchParams.set("api", "1");
 url.searchParams.set(provider.parameter, destination);
 if (provider === navigationMaps.waze) url.search = url.search.replaceAll("+", "%20");

 return <a className="navigate-address" href={url.href} target="_blank" rel="noopener noreferrer" aria-label={"Navigovat na adresu " + destination}>
  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="m21 3-6.3 18-3.9-7.8L3 9.3 21 3Z"/></svg>
  Navigovat
 </a>;
}
