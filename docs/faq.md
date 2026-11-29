# Key challenges and how we address them

## 1. Telling pedestrians from vehicles (passability analysis)

**Problem:** To judge which roads are passable, and for whom, we need to know whether a person is walking or driving.

**Solution:**
- Use the phone's GPS and gyroscope to detect whether the person is moving, and if so, whether on foot or in a vehicle.
- This adds little in a city-wide evacuation.
- It is useful for a single site, such as a plant or campus. The solution can be tailored for a company that runs such a site.

## 2. Local help requests

**Problem:** Someone nearby, for example an elderly resident, needs individual help that the general evacuation plan does not provide.

**Solution:**
- **Private deployments:** everything is coordinated top-down by the operator.
- **Public deployments:** citizens can report that they need help, at one of two levels:
  - **Soft:** any vehicle is enough.
  - **Hard:** specialised equipment is needed.
- Other citizens see the open requests nearby, up to a set limit, and can choose to help.

## 3. Prioritising the population

**Problem:** How do we route a person with a disability? More broadly, how do we route and divide the population intelligently?

**Solution:** We infer mobility from movement speed. A speed no human can reach on foot means the person is in a vehicle. That person can move faster, so they get a lower priority.

## 4. Connectivity

**Problems:**
1. The internet may go down, either because infrastructure is destroyed or because the network is overloaded when everyone panics and calls at once. How do people still reach the system?
2. How do we cope with a low-bandwidth link?

**Solution:**
- **Internet available:** the system works over the internet.
- **Internet down or low bandwidth:** we fall back to satellite connectivity through IRIS².