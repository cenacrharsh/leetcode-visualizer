// input: nums = [1,1,1,2,2,3], k = 2
// input: nums = [1], k = 1
// expected: [2,1]
// expected: [1]
class Solution {
public:
    vector<int> topKFrequent(vector<int>& nums, int k) {
        unordered_map<int, int> count;
        for (int x : nums) count[x]++;
        // min-heap of (frequency, value), kept at size k
        priority_queue<pair<int, int>, vector<pair<int, int>>, greater<pair<int, int>>> heap;
        for (auto& [value, freq] : count) {
            heap.push({freq, value});
            if (heap.size() > k) heap.pop();
        }
        vector<int> result;
        while (!heap.empty()) {
            result.push_back(heap.top().second);
            heap.pop();
        }
        return result;
    }
};
