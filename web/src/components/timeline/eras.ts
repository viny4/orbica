// Each decade in one line: what changed, and why the launch curve looks the
// way it does. Shared by the timeline and the year pages.
export const ERAS: Record<number, { title: string; story: string }> = {
  1950: { title: "The dawn of the space age", story: "Sputnik 1 opens the space age in October 1957. The first satellites are tiny, and many rockets fail." },
  1960: { title: "The space race", story: "The US and the Soviet Union race to the Moon: the first human in orbit in 1961, Apollo 11 on the Moon in 1969." },
  1970: { title: "Space stations", story: "Salyut and Skylab put people in orbit for months, and an Apollo and a Soyuz dock together in 1975." },
  1980: { title: "The Shuttle era", story: "The Space Shuttle flies from 1981 while the Soviet Union launches at its Cold War peak." },
  1990: { title: "After the Cold War", story: "Launch rates fall. Hubble goes up in 1990, and the first piece of the ISS in 1998." },
  2000: { title: "Building the ISS", story: "The station is assembled in orbit, China flies its first astronaut in 2003, and SpaceX reaches orbit in 2008." },
  2010: { title: "Rockets that come back", story: "Falcon 9 lands its first booster in 2015, and reusable rockets make launches cheaper and more frequent." },
  2020: { title: "Megaconstellations", story: "Thousands of internet satellites push launch counts to new records almost every year." },
};

export const eraOf = (year: number) => ERAS[Math.floor(year / 10) * 10];
