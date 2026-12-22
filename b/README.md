# GridTrace building counts

Number of buildings in each 0.001° square (about 100 m) across South Africa and its neighbours, from the
Overture Maps Foundation buildings theme, release 2026-12-16.0.

Each `{tx}_{ty}.bin` file covers a 0.25° tile whose south-west corner is at longitude 16.3 + 0.25·tx and latitude −35.2 + 0.25·ty.
Every record is 4 bytes: x (uint8), y (uint8) giving the square within the tile, then the count (uint16, little-endian).
A building is counted in the square that holds the centre of its bounding box.

Data © OpenStreetMap contributors, Microsoft, Google, via the Overture Maps Foundation.
This derived database is made available under the Open Database License (ODbL) v1.0: https://opendatacommons.org/licenses/odbl/1-0/
