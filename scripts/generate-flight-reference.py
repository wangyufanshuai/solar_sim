"""Independent six-hour LEO calculation using SciPy Radau and zonal-potential gradients."""
import json
from pathlib import Path
import numpy as np
import scipy
from scipy.integrate import solve_ivp
from scipy.special import eval_legendre

mu, radius = 3.986004418e14, 6378137.0
zonals = [1.08262668e-3, -2.532e-6, -1.6196e-6]
inc = np.deg2rad(51.64)
speed = np.sqrt(mu/(radius+400000))
initial = [radius+400000, 0, 0, 0, speed*np.cos(inc), speed*np.sin(inc), 419725]
sun = np.array([149597870700., 0, 0])
moon = np.array([384400000., 50000000., 10000000.])
parameters = dict(mu=mu, radius=radius, zonals=zonals, densityAt400Km=3e-12,
                  scaleHeightM=60000, cd=2.2, dragAreaM2=20, omega=7.2921159e-5,
                  sunPositionM=sun.tolist(), srpAreaM2=20, cr=1.5, irradiance=1361,
                  moonPositionM=moon.tolist(), moonMu=4.9028001184575496e12)


def derivative(t, y):
    r, v, mass = y[:3], y[3:6], y[6]
    norm = np.linalg.norm(r)
    s = r[2]/norm
    acceleration = -mu*r/norm**3
    for n, jn in enumerate(zonals, 2):
        pn = eval_legendre(n, s)
        dp = n*(s*pn-eval_legendre(n-1,s))/(s*s-1)
        acceleration += mu/norm**3*jn*(radius/norm)**n*((n+1)*pn*r+dp*(s*r-norm*np.array([0,0,1])))
    delta = moon-r
    acceleration += parameters['moonMu']*(delta/np.linalg.norm(delta)**3-moon/np.linalg.norm(moon)**3)
    relative_v = v-np.cross([0,0,parameters['omega']],r)
    rho = parameters['densityAt400Km']*np.exp(-(norm-radius-400000)/parameters['scaleHeightM'])
    acceleration -= 0.5*rho*parameters['cd']*parameters['dragAreaM2']/mass*np.linalg.norm(relative_v)*relative_v
    ray = r-sun
    closest = sun+np.clip(-np.dot(sun,ray)/np.dot(ray,ray),0,1)*ray
    if np.linalg.norm(closest)>radius:
        acceleration += parameters['irradiance']/299792458*parameters['cr']*parameters['srpAreaM2']/mass*(149597870700/np.linalg.norm(ray))**2*ray/np.linalg.norm(ray)
    return np.r_[v, acceleration, 0.]


times = np.arange(0.,21600.1,120.)
result = solve_ivp(derivative,(0,21600),initial,method='Radau',t_eval=times,
                   rtol=2e-12,atol=[1e-5]*3+[1e-8]*3+[1e-8],max_step=20)
if not result.success:
    raise RuntimeError(result.message)
output = dict(source='SciPy Radau independent force implementation', scipy=scipy.__version__,
              parameters=parameters, initialState=initial, timesS=times.tolist(), states=result.y.T.tolist(),
              solver=dict(method='Radau',rtol=2e-12,maxStepS=20,forceEvaluations=result.nfev))
path = Path('scripts/fixtures/flight-radau.json')
path.write_text(json.dumps(output,indent=2)+'\n',encoding='utf-8')
print(json.dumps(dict(output=str(path),samples=len(times),forceEvaluations=result.nfev)))
