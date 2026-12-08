// input: ["RecentCounter","ping","ping","ping","ping"]
// input: [[],[1],[100],[3001],[3002]]
// expected: [null,1,2,3,3]
class RecentCounter {
    queue<int> pings;
public:
    RecentCounter() {}

    int ping(int t) {
        pings.push(t);
        while (pings.front() < t - 3000) pings.pop();
        return pings.size();
    }
};
