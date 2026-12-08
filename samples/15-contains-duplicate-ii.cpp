// input: nums = [1,2,3,1], k = 3
// input: nums = [1,2,3,1,2,3], k = 2
// expected: true
// expected: false
class Solution {
public:
    bool containsNearbyDuplicate(vector<int>& nums, int k) {
        set<int> window;
        for (int i = 0; i < nums.size(); i++) {
            if (window.count(nums[i])) return true;
            window.insert(nums[i]);
            if (window.size() > k) window.erase(nums[i - k]);
        }
        return false;
    }
};
