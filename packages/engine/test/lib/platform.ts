// Windows reads the home folder from USERPROFILE.
export const homeEnv = (dir: string) => ({ HOME: dir, USERPROFILE: dir });
