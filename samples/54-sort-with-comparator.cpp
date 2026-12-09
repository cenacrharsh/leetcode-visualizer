// input: intervals = [[1,3],[8,10],[2,6],[15,18]]
// expected: [[1,6],[8,10],[15,18]]
class Solution {
public:
    vector<vector<int>> merge(vector<vector<int>>& intervals) {
        sort(intervals.begin(), intervals.end(), [](const vector<int>& a, const vector<int>& b) { return a[0] < b[0]; });
        vector<vector<int>> merged;
        for (auto& iv : intervals) {
            if (merged.empty() || merged.back()[1] < iv[0]) merged.push_back(iv);
            else merged.back()[1] = max(merged.back()[1], iv[1]);
        }
        return merged;
    }
};
